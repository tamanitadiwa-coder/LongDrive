// Local stand-in for the deployed handle registry: runs the REAL worker code
// (src/worker.js) against a real SQLite database with the REAL migrations, so
// the UNIQUE constraints behave exactly as they do in Cloudflare D1.
//
//   node backend/handles/dev-server.mjs [port] [dbfile]     (default 8787, in-memory)
//
// Used by the automated tests; also handy for trying the registration
// screen locally with CONFIG.online.handleApi = 'http://localhost:8787'.
// Needs Node 22+ (built-in node:sqlite).
import http from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from './src/worker.js';

/** The small part of the D1 API the worker uses, over node:sqlite. */
export function d1(file = ':memory:', { migrate = true } = {}) {
  const db = new DatabaseSync(file);
  const dir = new URL('./migrations/', import.meta.url);
  if (migrate) for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(f, dir), 'utf8'));
  return {
    raw: db,
    /** D1 batch(): all statements in one transaction (all or nothing). */
    async batch(stmts) {
      db.exec('BEGIN');
      try { const out = []; for (const s of stmts) out.push(await s.run()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    prepare(sql) {
      const st = db.prepare(sql);
      const bound = (args) => ({
        async first() { return st.get(...args) || null; },
        async run() { const r = st.run(...args); return { success: true, meta: { changes: r.changes } }; },
        async all() { return { results: st.all(...args) }; },
      });
      return { bind: (...args) => bound(args), ...bound([]) };
    },
  };
}

export function serve(port = 8787, file = ':memory:', origins = '*') {
  // a fixed, NON-secret pepper for local testing only; the deployed Worker gets its own secret
  const env = { DB: d1(file), ALLOWED_ORIGINS: origins, PIN_PEPPER: process.env.PIN_PEPPER || 'local-dev-pepper-NOT-SECRET-0123456789abcdef' };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const request = new Request(`http://localhost:${port}${req.url}`, {
      method: req.method, headers: req.headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
    });
    const r = await worker.fetch(request, env);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  return new Promise((resolve) => server.listen(port, () => resolve({ server, env })));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2]) || 8787;
  await serve(port, process.argv[3] || ':memory:');
  console.log(`LongDrive handle registry (local) on http://localhost:${port}`);
}
