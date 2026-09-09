import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { PackageTransactions } from './host/package-transactions.js';

const args = process.argv.slice(2);
const value = (key: string) => { const at = args.indexOf(key); if (at < 0 || !args[at + 1]) throw new Error(`Missing ${key}`); return args[at + 1]!; };
async function main() {
  const home = value('--home'), profile = value('--profile'), id = value('--operation');
  if (!isAbsolute(home) || !/^[\w.-]+$/.test(profile)) throw new Error('Absolute Home and valid profile required');
  const runtime = JSON.parse(await readFile(join(home, 'plugin-data', 'dsh-resource-management', profile, 'package-operations/runtime.json'), 'utf8'));
  if (await realpath(runtime.home) !== await realpath(home) || runtime.profile !== profile || !isAbsolute(runtime.cli)
    || !Number.isSafeInteger(runtime.pid) || runtime.pid < 1) throw new Error('Maintenance target does not match recorded runtime');
  try { process.kill(runtime.pid, 0); throw new Error('Stop the DSH instance before offline package recovery'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
  const manager = new PackageTransactions(home, profile, runtime.cli, undefined, () => true, true);
  await manager.ready;
  const result = await manager.restore(id);
  console.log(JSON.stringify(result, null, 2));
  if (result.state !== 'restart-required') process.exitCode = 1;
}
main().catch(error => { console.error(String(error)); process.exitCode = 1; });
