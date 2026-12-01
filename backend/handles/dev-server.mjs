// Local stand-in for the deployed handle registry: runs the REAL worker code
// (src/worker.js) against a real SQLite database with the REAL schema, so
// the UNIQUE constraints behave exactly as they do in Cloudflare D1.
//
//   node backend/handles/dev-server.mjs [port] [dbfile]     (default 8787, in-memory)
//
// Used by the automated tests; also handy for trying the registration
// screen locally with CONFIG.online.handleApi = 'http://localhost:8787'.
// Needs Node 22+ (built-in node:sqlite).
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from './src/worker.js';

/** The small part of the D1 API the worker uses, over node:sqlite. */
export function d1(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  return {
    raw: db,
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
  const env = { DB: d1(file), ALLOWED_ORIGINS: origins };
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
