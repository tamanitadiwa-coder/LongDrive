// LongDrive — the mobile app's Worker client (mobile/src/net/client.ts)
// against the real Worker code (backend/handles/src/worker.js + migrations on
// SQLite), the way a phone calls it: no Origin header, while the Worker only
// allows the GitHub Pages origin for browsers. Not the deployed Worker.
// Run: node --no-warnings tests/mobile_client_test.mjs
import { serve } from '../backend/handles/dev-server.mjs';
import { createClient } from '../mobile/src/net/client.ts';
import { distanceAt } from '../backend/handles/src/run-rules.js';

let pass = 0, fail = 0;
const ok = (n, c, i = '') => { if (c) { pass++; console.log('ok  ', n); } else { fail++; console.log('FAIL', n, i); } };
const PORT = 8797;
const { server } = await serve(PORT, ':memory:', 'https://tamanitadiwa-coder.github.io');
const api = createClient(`http://127.0.0.1:${PORT}`);
try {
  const h = await api.health();
  ok('health: ready, PIN hashing configured', h.status === 200 && h.body.ready === true && h.body.pin === true, JSON.stringify(h.body));
  const id = crypto.randomUUID(); // the app will make this with expo-crypto (Hermes has no crypto.randomUUID)
  const name = 'Mobile_' + Math.floor(Math.random() * 1e6);
  ok('check name: available', (await api.checkHandle(name)).body.available === true);
  const c = await api.claim(name, id, '4821');
  ok('claim name + PIN → token (no Origin header, like a phone)', (c.status === 200 || c.status === 201) && typeof c.body.token === 'string', JSON.stringify(c.body));
  const a = { playerId: id, token: c.body.token };
  ok('wrong PIN restore refused', (await api.restore(name, '1111')).status === 403);
  const r = await api.restore(name, '4821');
  ok('restore with name + PIN → same player, new token', r.status === 200 && r.body.playerId === id && typeof r.body.token === 'string');
  a.token = r.body.token;
  const now = Date.now(), T = 95;
  const run = { id: (now - T * 1000 - 3000).toString(36) + '-mob1', distance: Math.floor(distanceAt(T)), score: Math.floor(distanceAt(T)) + 250, timeSec: T, nearMisses: 2, bestCombo: 2 /* 50×2 + 50×3 */, endedAt: now, car: 'coupe', careerRuns: 1 };
  const s = await api.submitRun(a, run);
  ok('run accepted with rank 1 and world record', s.status === 200 && s.body.accepted === true && s.body.after?.rank === 1 && s.body.worldRecord === true, JSON.stringify(s.body));
  const d = await api.submitRun(a, run);
  ok('same run again → duplicate, counted once', d.status === 200 && d.body.duplicate === true && d.body.after?.runs === 1);
  const bad = await api.submitRun(a, { ...run, id: (now - 5000).toString(36) + '-mob2', score: 9_999_999 });
  ok('impossible run refused (422)', bad.status === 422, String(bad.status));
  const noauth = await api.submitRun({ playerId: id, token: 'x' }, { ...run, id: (now - 9000).toString(36) + '-mob3' });
  ok('wrong token refused (403)', noauth.status === 403, String(noauth.status));
  const b = await api.leaderboard();
  ok('Top 100: our row, names only', b.status === 200 && b.body.rows?.[0]?.name === name && !JSON.stringify(b.body).includes(id) && !JSON.stringify(b.body).includes(a.token));
  const me = await api.leaderboardMe(a);
  ok('my position', me.status === 200 && me.body.me?.rank === 1);
  const sv = await api.save(a, JSON.stringify({ version: 4, best: 1 }), 1, 0); // the browser sends its sealed save as text + a progress number
  ok('cloud save (revision 0 → 1)', sv.status === 200 && sv.body.rev === 1, JSON.stringify(sv.body));
  const stale = await api.save(a, JSON.stringify({ version: 4, best: 0 }), 0, 0);
  ok('older revision can never overwrite newer progress (409)', stale.status === 409, String(stale.status));
  const ld = await api.load(a);
  ok('cloud load returns the saved progress', ld.status === 200 && ld.body.rev === 1);
  ok('delete needs the PIN', (await api.deleteAccount(a, '0000')).status === 403);
  ok('delete account', (await api.deleteAccount(a, '4821')).status === 200);
  ok('deleted driver gone from the ranking', !JSON.stringify((await api.leaderboard()).body).includes(name));
} finally {
  server.close();
}
console.log(`\n${pass} passed, ${fail} failed  (real Worker code on local SQLite — not the deployed Worker)`);
process.exit(fail ? 1 : 0);
