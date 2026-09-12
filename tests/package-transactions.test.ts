import { mkdtemp, mkdir, writeFile, access, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { PackageTransactions } from '../src/host/package-transactions.js';

it('admits only the pinned RC2 CLI before creating profile management state', async () => {
  const root = await mkdtemp(join(tmpdir(), 'resource-rc2-cli-'));
  try {
    const cli = join(root, 'cli', 'lib', 'index.js');
    await mkdir(join(root, 'cli', 'lib'), { recursive: true });
    await writeFile(cli, '');
    const manifest = join(root, 'cli', 'package.json');
    const home = join(root, 'home');
    await writeFile(manifest, JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.1.5-rc.1' }));
    const rejected = new PackageTransactions(home, 'fixture', cli, undefined, () => true, true);
    await expect(rejected.ready).rejects.toThrow('pinned DSH 0.1.5-rc.2');
    await expect(access(home)).rejects.toThrow();
    await writeFile(manifest, JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.1.5-rc.2' }));
    const accepted = new PackageTransactions(home, 'fixture', cli, undefined, () => true, true);
    await accepted.ready;
    await expect(access(accepted.directory)).resolves.toBeUndefined();
    await expect(access(join(accepted.directory, 'runtime.json'))).rejects.toThrow();
  } finally { await rm(root, { recursive: true, force: true }); }
});
