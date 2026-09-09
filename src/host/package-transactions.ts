import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, copyFile, realpath, open, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import * as tar from 'tar';
import type { LoaderLike } from './loader-adapters.js';

export interface PackageChange {
  requestKey: string; packageName: string; artifact: string; sha256: string;
  expectedVersion: string; expectedRevision: string; dataMigration: 'none';
}
export interface PackageOperation {
  id: string; request: PackageChange; version: string; previousVersion: string;
  state: 'prepared' | 'installing' | 'restart-required' | 'verified' | 'restoring' | 'restored' | 'unknown' | 'failed';
  bootId: string; previousSha256: string; error?: string; host?: string; client: 'restart-required' | 'not-verified';
}
const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const parse = (text: string) => JSON.parse(text) as Record<string, any>;

/** Profile-owned package transactions. Never swaps cached host modules or touches the shared DSH distribution. */
export class PackageTransactions {
  readonly bootId = `${process.pid}:${performance.timeOrigin}`;
  readonly ready: Promise<void>;
  private records = new Map<string, PackageOperation>();
  private tail: Promise<unknown> = Promise.resolve();
  private hooks = new Set<(packageName: string) => Promise<void>>();
  changing = false;
  readonly directory: string;
  readonly profileDirectory: string;
  constructor(private home: string, private profile: string, private cli: string, private loader: LoaderLike | undefined,
    private idle: () => boolean, private offline = false) {
    if (!isAbsolute(home) || !/^[\w.-]+$/.test(profile)) throw new Error('Absolute Home and simple profile name required');
    this.profileDirectory = join(home, 'profiles', profile);
    this.directory = join(home, 'plugin-data', 'dsh-resource-management', profile, 'package-operations');
    this.ready = this.load();
  }
  private async load() {
    const cliFile = await realpath(this.cli);
    const cliPackage = parse(await readFile(join(dirname(dirname(cliFile)), 'package.json'), 'utf8'));
    if (cliPackage.name !== '@deepseek-ai/dsh' || cliPackage.version !== '0.1.2-rc.1') throw new Error('Package management requires the verified official RC1 CLI');
    this.cli = cliFile;
    await mkdir(this.directory, { recursive: true });
    if (!this.offline) await writeFile(join(this.directory, 'runtime.json'), JSON.stringify({ home: this.home, profile: this.profile, cli: this.cli, pid: process.pid }));
    try {
      const rows: PackageOperation[] = JSON.parse(await readFile(join(this.directory, 'operations.json'), 'utf8'));
      for (const row of rows) this.records.set(row.id, ['installing', 'restoring'].includes(row.state) ? { ...row, state: 'unknown' } : row);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  private async save(operation: PackageOperation) {
    this.records.set(operation.id, structuredClone(operation));
    const path = join(this.directory, 'operations.json'), tmp = path + '.' + process.pid;
    const file = await open(tmp, 'w');
    try { await file.writeFile(JSON.stringify([...this.records.values()], null, 2)); await file.sync(); } finally { await file.close(); }
    await rename(tmp, path);
  }
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(async () => { await this.ready; return work(); });
    this.tail = next.catch(() => {}); return next;
  }
  beforeChange(hook: (name: string) => Promise<void>): () => void { this.hooks.add(hook); return () => { this.hooks.delete(hook); }; }
  private maintenance<T>(work: () => Promise<T>): Promise<T> {
    return this.serial(async () => {
      const path = join(this.directory, 'install.lock');
      let lock;
      try { lock = await open(path, 'wx'); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        const pid = Number(await readFile(path, 'utf8'));
        if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('Invalid maintenance lock');
        try { process.kill(pid, 0); throw new Error('Another package maintenance operation is active'); }
        catch (alive) { if ((alive as NodeJS.ErrnoException).code !== 'ESRCH') throw alive; }
        await unlink(path); lock = await open(path, 'wx');
      }
      await lock.writeFile(String(process.pid)); await lock.sync();
      this.changing = true;
      try { return await work(); } finally { this.changing = false; await lock.close(); await unlink(path); }
    });
  }
  private async installed(name: string) {
    if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name)) throw new Error('Invalid package name');
    const manifest = join(this.profileDirectory, 'node_modules', name, 'package.json');
    const file = await realpath(manifest), path = dirname(file);
    const within = relative(await realpath(this.profileDirectory), path);
    if (within.startsWith('..') || isAbsolute(within)) throw new Error('Installed package escapes this profile');
    return { path, manifest: parse(await readFile(file, 'utf8')) };
  }
  async inventory(packageName: string) {
    const installed = await this.installed(packageName);
    const revision = hash(await readFile(join(this.profileDirectory, 'package.json')));
    return { packageName, version: installed.manifest.version, revision,
      entries: [...(this.loader?.entries() ?? [])].filter(e => e.options.name === packageName).map(e => ({ id: e.id, disabled: e.disabled, state: e.fiber?.state ?? null })) };
  }
  prepare(request: PackageChange): Promise<PackageOperation> {
    return this.serial(async () => {
      if (!request.requestKey || request.requestKey.length > 200 || !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(request.packageName)
        || request.packageName.startsWith('@deepseek-ai/') || !isAbsolute(request.artifact) || !/^[a-f0-9]{64}$/.test(request.sha256)
        || request.dataMigration !== 'none') throw new Error('Invalid package change; only external packages with no data migration are supported');
      const old = [...this.records.values()].find(o => o.request.requestKey === request.requestKey);
      if (old) { if (JSON.stringify(old.request) !== JSON.stringify(request)) throw new Error('requestKey conflicts'); return structuredClone(old); }
      const current = await this.inventory(request.packageName);
      if (current.version !== request.expectedVersion || current.revision !== request.expectedRevision) throw new Error('Package base revision conflicts');
      const bytes = await readFile(request.artifact);
      if (bytes.length > 64 * 1024 * 1024 || hash(bytes) !== request.sha256) throw new Error('Artifact digest or size mismatch');
      const id = randomUUID(), directory = join(this.directory, id); await mkdir(directory);
      const artifact = join(directory, 'next.tgz'); await writeFile(artifact, bytes);
      let manifest = '', count = 0, total = 0, archiveError = '';
      await tar.t({ file: artifact, onReadEntry: entry => {
        const name = entry.path.replaceAll('\\', '/'); total += entry.size;
        if (!name.startsWith('package/') || name.split('/').includes('..') || name.includes('/node_modules/')
          || !['File', 'Directory'].includes(entry.type) || total > 128 * 1024 * 1024) archiveError = 'Unsupported archive layout';
        if (name === 'package/package.json') { count++; entry.on('data', chunk => {
          if (manifest.length + chunk.length > 1024 * 1024) archiveError = 'Package manifest too large';
          else manifest += chunk.toString();
        }); }
      } });
      if (archiveError) throw new Error(archiveError);
      const next = parse(manifest);
      if (count !== 1 || next.name !== request.packageName || typeof next.version !== 'string' || next.version === current.version) throw new Error('Archive package identity/version mismatch');
      const installed = await this.installed(request.packageName);
      await tar.c({ gzip: true, file: join(directory, 'previous.tgz'), cwd: installed.path, prefix: 'package',
        filter: path => !path.split(/[\\/]/).includes('node_modules') }, ['.']);
      for (const name of ['package.json', 'pnpm-lock.yaml', 'cordis.patch.yml']) {
        try { await copyFile(join(this.profileDirectory, name), join(directory, name)); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      }
      const operation: PackageOperation = { id, request: structuredClone(request), version: next.version, previousVersion: current.version,
        state: 'prepared', bootId: this.bootId, previousSha256: hash(await readFile(join(directory, 'previous.tgz'))), client: 'not-verified' };
      await this.save(operation); return structuredClone(operation);
    });
  }
  activate(id: string): Promise<PackageOperation> {
    return this.maintenance(async () => {
      const operation = this.records.get(id); if (!operation) throw new Error('Unknown package operation');
      if (operation.state !== 'prepared') return structuredClone(operation);
      const current = await this.inventory(operation.request.packageName);
      if (current.version !== operation.previousVersion || current.revision !== operation.request.expectedRevision) throw new Error('Package base changed after preparation');
      for (const hook of this.hooks) await hook(operation.request.packageName);
      if (!this.idle()) throw new Error('Package installation requires all DSH agents to be idle');
      operation.state = 'installing'; await this.save(operation);
      try {
        await this.install(operation, 'next.tgz');
        const installed = await this.installed(operation.request.packageName);
        if (installed.manifest.version !== operation.version) throw new Error('Installed version did not match artifact');
        operation.state = 'restart-required'; operation.client = 'restart-required';
      } catch (error) {
        operation.error = String(error); operation.state = 'restoring'; await this.save(operation);
        try { await this.install(operation, 'previous.tgz', true); operation.state = 'restart-required'; operation.version = operation.previousVersion; operation.client = 'restart-required'; }
        catch (restore) { operation.state = 'unknown'; operation.error += '; restore: ' + String(restore); }
      }
      await this.save(operation); return structuredClone(operation);
    });
  }
  async query(id: string): Promise<PackageOperation> {
    await this.ready;
    if (this.changing) {
      const operation = this.records.get(id); if (!operation) throw new Error('Unknown package operation');
      return structuredClone(operation);
    }
    return this.serial(async () => {
      const operation = this.records.get(id); if (!operation) throw new Error('Unknown package operation');
      if (operation.state === 'restart-required' && operation.bootId !== this.bootId) {
        const inventory = await this.inventory(operation.request.packageName);
        if (inventory.version !== operation.version) operation.state = 'unknown';
        else if (inventory.entries.some(e => e.state === 3)) { operation.state = 'failed'; operation.host = 'failed'; }
        else if (inventory.entries.length && inventory.entries.every(e => e.disabled || e.state === 2)) {
          operation.state = operation.version === operation.previousVersion ? 'restored' : 'verified'; operation.host = 'active';
        } else operation.host = 'waiting';
        // No public page activation receipt for installed bundles. Do not claim Client success.
        operation.client = 'not-verified'; await this.save(operation);
      }
      return structuredClone(operation);
    });
  }
  restore(id: string): Promise<PackageOperation> {
    return this.maintenance(async () => {
      const operation = this.records.get(id); if (!operation) throw new Error('Unknown package operation');
      try {
        const current = await this.installed(operation.request.packageName);
        if (![operation.previousVersion, operation.version].includes(current.manifest.version)) throw new Error('Target has another version; refusing to overwrite a later update');
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      for (const hook of this.hooks) await hook(operation.request.packageName);
      if (!this.idle()) throw new Error('Restoration requires all agents idle');
      operation.state = 'restoring'; await this.save(operation);
      try { await this.install(operation, 'previous.tgz', true); operation.version = operation.previousVersion; operation.state = 'restart-required'; operation.bootId = this.bootId; }
      catch (error) { operation.state = 'unknown'; operation.error = String(error); }
      await this.save(operation); return structuredClone(operation);
    });
  }
  private async install(operation: PackageOperation, file: string, restore = false) {
    const directory = join(this.directory, operation.id), artifact = join(directory, file);
    if (hash(await readFile(artifact)) !== (restore ? operation.previousSha256 : operation.request.sha256)) throw new Error('Prepared artifact changed');
    const profileFile = join(this.profileDirectory, 'package.json');
    const configured = parse(await readFile(profileFile, 'utf8'));
    configured.dependencies = { ...configured.dependencies, [operation.request.packageName]: 'file:' + artifact.replaceAll('\\', '/') };
    await writeFile(profileFile, JSON.stringify(configured, null, 2) + '\n');
    // Only fixed switches cross the official Windows CLI's shell forwarder.
    // The reviewed artifact path is a manifest value, never shell source.
    const result = await new Promise<number>((resolve, reject) => {
      const child = spawn(process.execPath, [this.cli, 'plugin', '--profile', this.profile, 'install', '--ignore-scripts', '--no-frozen-lockfile'],
        { cwd: directory, env: { ...process.env, DSH_HOME: this.home }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let log = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { log = (log + data).slice(-65536); });
      child.once('error', reject); child.once('exit', code => { void writeFile(join(directory, 'install.log'), log).then(() => resolve(code ?? 1), reject); });
    });
    if (result !== 0) throw new Error('Official profile package installation failed; inspect operation install.log');
    // Preserve the reviewed bundle list; dependency bundle discovery must not enable Suite children twice.
    const before = parse(await readFile(join(directory, 'package.json'), 'utf8'));
    const current = parse(await readFile(join(this.profileDirectory, 'package.json'), 'utf8'));
    current.dsh = before.dsh;
    await writeFile(join(this.profileDirectory, 'package.json'), JSON.stringify(current, null, 2) + '\n');
    // Installation never writes panel values or cordis.patch.yml. Preserve any
    // user configuration edits made since preparation when restoring the code.
  }
}
