// End-to-end check of the registry running in Cloudflare's own runtime.
//   node tests/live_test.mjs                       → starts `wrangler dev` (workerd + local D1) and tests it
//   LONGDRIVE_API=https://… node tests/live_test.mjs → tests a DEPLOYED Worker (creates/deletes throwaway "Chk_" drivers)
// Needs `npm install` in backend/handles for the local mode.
import { spawn } from 'node:child_process';
import { writeFileSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runChecks } from '../backend/handles/check/registry-check.js';

const dir = fileURLToPath(new URL('../backend/handles/', import.meta.url));
const ORIGIN = 'https://tamanitadiwa-coder.github.io';
let api = process.env.LONGDRIVE_API || '';
let proc = null;
if (!api) {
  if (!existsSync(dir + '.dev.vars')) writeFileSync(dir + '.dev.vars', 'PIN_PEPPER=local-dev-pepper-NOT-SECRET-0123456789abcdef\n');
  rmSync(dir + '.wrangler', { recursive: true, force: true }); // fresh local database each run
  const port = 8790;
  const run = (args) => new Promise((res) => spawn('npx', args, { cwd: dir, stdio: 'ignore' }).on('exit', res));
  // LONGDRIVE_SKIP_MIGRATIONS=1: start from an EMPTY database, as when a deploy skipped the migration
  if (!process.env.LONGDRIVE_SKIP_MIGRATIONS) await run(['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local']);
  proc = spawn('npx', ['wrangler', 'dev', '--port', String(port), '--ip', '127.0.0.1'], { cwd: dir, stdio: 'ignore', detached: true });
  api = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(api + '/v1/health'); if (r.ok) break; } catch (_) {}
    await new Promise((r) => setTimeout(r, 500));
  }
}
const where = process.env.LONGDRIVE_API ? `DEPLOYED Worker ${api}` : `Cloudflare runtime (workerd) + local D1 via wrangler dev${process.env.LONGDRIVE_SKIP_MIGRATIONS ? ', starting with NO tables' : ''}`;
const out = await runChecks(api, { origin: ORIGIN, onResult: (r) => console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.detail ? '  [' + r.detail + ']' : ''}`) });
console.log(`\n${out.passed}/${out.passed + out.failed} passed  (${where})`);
if (proc) { try { process.kill(-proc.pid); } catch (_) {} }
process.exit(out.failed ? 1 : 0);
