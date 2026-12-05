// Leaderboard API tests: the real Worker (src/worker.js, or dist/worker.js
// with LONGDRIVE_WORKER=dist) on real SQLite with the real migrations.
// Not the deployed Cloudflare service.
import { d1 } from '../backend/handles/dev-server.mjs';
import { distanceAt } from '../backend/handles/src/run-rules.js';
const { default: worker } = await import(process.env.LONGDRIVE_WORKER === 'dist' ? '../backend/handles/dist/worker.js' : '../backend/handles/src/worker.js');

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? '  [' + detail + ']' : ''}`); };
const env = { DB: d1(), ALLOWED_ORIGINS: '*', PIN_PEPPER: 'test-pepper-0123456789abcdef0123456789abcdef' };
const call = async (method, path, body) => {
  const r = await worker.fetch(new Request('https://h.example' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), env);
  return { status: r.status, body: await r.json(), headers: r.headers };
};
const PINS = ['4827', '5038', '6150', '7305', '8273', '2580', '3920', '6604'];
async function driver(name, i = 0) {
  const playerId = `lb-${String(i).padStart(4, '0')}-${name.toLowerCase().replace(/[^a-z0-9]/g, '').padEnd(8, 'x').slice(0, 8)}-aaaa-bbbbbbbbbbbb`;
  const r = await call('POST', '/v1/handles', { handle: name, playerId, pin: PINS[i % PINS.length] });
  if (r.status !== 201) throw new Error(`register ${name}: ${r.status} ${JSON.stringify(r.body)}`);
  return { name, playerId, token: r.body.token };
}
// a run as the game would produce it: distance from the speed curve, score = metres + bonuses
let clock = Date.now() - 20 * 24 * 3600 * 1000; // runs spaced 10 minutes apart, never overlapping
function run({ sec = 60, near = 0, combo = 0, bonus = 0, car = 'coupe', start } = {}) {
  const s = start ?? (clock += 10 * 60 * 1000);
  const distance = Math.floor(distanceAt(sec));
  return { id: s.toString(36) + '-' + Math.random().toString(36).slice(2, 8), distance, score: distance + bonus, timeSec: sec,
    endedAt: s + Math.ceil(sec * 1000) + 30, nearMisses: near, bestCombo: combo, car };
}
const submit = (d, r) => call('POST', '/v1/runs', { playerId: d.playerId, token: d.token, run: r });

// ---- new player
const A = await driver('Alpha_One', 1), B = await driver('Bravo_Two', 2), C = await driver('Charlie_3', 3);
let r = await submit(A, run({ sec: 60 }));
check('new player: run accepted, rank #1 of 1, personal best set', r.status === 200 && r.body.accepted && r.body.after.rank === 1 && r.body.total === 1 && r.body.before === null && r.body.improvedDistance, JSON.stringify(r.body));
check('…first run on an empty board is the world record (server-confirmed)', r.body.worldRecord === true);
const d60 = r.body.after.distance;

// ---- improving, lower, duplicate
const better = run({ sec: 90, near: 2, combo: 2, bonus: 250, car: 'veloce' });
r = await submit(A, better);
check('existing player improves: new best distance + score, rank stays #1, world record again', r.body.accepted && r.body.improvedDistance && r.body.improvedScore
  && r.body.before.distance === d60 && r.body.after.distance === better.distance && r.body.after.car === 'veloce' && r.body.worldRecord, JSON.stringify(r.body.after));
r = await submit(A, run({ sec: 30 }));
check('lower run: accepted and counted, but the record does NOT go down (no improvement, no world record)', r.body.accepted && !r.body.improvedDistance && !r.body.worldRecord
  && r.body.after.distance === better.distance && r.body.after.car === 'veloce' && r.body.after.runs === 3, JSON.stringify(r.body.after));
r = await submit(A, better);
check('duplicate (same run again): not counted twice', r.status === 200 && r.body.duplicate === true && r.body.accepted === false && r.body.after.runs === 3);
const one = run({ sec: 20 });
const twice = await Promise.all([1, 2, 3].map(() => submit(A, one)));
check('the same run sent 3× at once: counted exactly once', twice.filter((x) => x.body.accepted).length === 1, twice.map((x) => x.status + (x.body.accepted ? 'A' : x.body.duplicate ? 'D' : '?')).join(' '));

// ---- two players race for the top, ties
r = await submit(B, run({ sec: 120 }));
check('two players: B passes A → B is #1 with a server-confirmed world record, A drops to #2', r.body.after.rank === 1 && r.body.worldRecord
  && (await call('POST', '/v1/leaderboard/me', { playerId: A.playerId, token: A.token })).body.me.rank === 2);
const bBest = r.body.after;
r = await submit(C, run({ sec: 120, near: 1, combo: 1, bonus: 100 }));
check('equal distance: the higher score ranks higher (C passes B on score) — still no new world record (distance not beaten)',
  r.body.after.distance === bBest.distance && r.body.after.rank === 1 && r.body.worldRecord === false, JSON.stringify(r.body));
const D = await driver('Delta_Four', 4);
r = await submit(D, run({ sec: 120, near: 1, combo: 1, bonus: 100 }));
check('equal distance AND score: whoever got there first stays ahead (D is #2 behind C)', r.body.after.rank === 2, `rank ${r.body.after.rank}`);
r = await submit(A, run({ sec: 120, near: 1, combo: 1, bonus: 100 }));
check('climbing without passing the record (A passes B on score): rank improves, no world record', r.body.accepted && r.body.before.rank > r.body.after.rank && !r.body.worldRecord, `${r.body.before.rank} → ${r.body.after.rank}`);

// ---- Top 100 and beyond
const many = [];
for (let i = 0; i < 105; i++) many.push(await driver('Racer_' + String(i).padStart(3, '0'), 10 + i));
for (let i = 0; i < many.length; i++) await submit(many[i], run({ sec: 10 + (i % 50) * 0.5 + i * 0.01 }));
const last = many[0]; // the shortest run
r = await call('GET', '/v1/leaderboard');
const rows = r.body.rows;
check('Top 100: exactly 100 rows, ranks 1…100 in order, longest distance first', rows.length === 100 && rows.every((x, i) => x.rank === i + 1)
  && rows.every((x, i) => !i || rows[i - 1].distance > x.distance || (rows[i - 1].distance === x.distance && rows[i - 1].score >= x.score)), `total ${r.body.total}`);
check('public rows carry only rank, name, distance, score, runs, car — no ids, tokens, PINs', rows.every((x) => Object.keys(x).sort().join() === 'car,distance,name,rank,runs,score')
  && !JSON.stringify(r.body).includes('lb-0') && !JSON.stringify(r.body).includes(A.token));
check('public page is cacheable briefly (20 s)', r.headers.get('Cache-Control') === 'public, max-age=20');
r = await call('POST', '/v1/leaderboard/me', { playerId: last.playerId, token: last.token });
check('player outside the Top 100 finds their own position (rank, total) and the drivers around them', r.body.me && r.body.me.rank > 100 && r.body.me.rank === r.body.total
  && r.body.around.some((x) => x.name === last.name && x.rank === r.body.me.rank) && r.body.around.length >= 4, `#${r.body.me && r.body.me.rank} of ${r.body.total}`);
r = await call('GET', '/v1/leaderboard?offset=100&limit=100');
check('page 2 (offset 100) continues the ranking', r.body.rows.length === r.body.total - 100 && r.body.rows[0].rank === 101);
const fresh = await driver('Echo_Five', 5);
r = await call('POST', '/v1/leaderboard/me', { playerId: fresh.playerId, token: fresh.token });
check('a signed-in driver with no ranked run yet: me = null (nothing invented)', r.status === 200 && r.body.me === null);

// ---- refusals
r = await submit(A, { ...run({ sec: 60 }), score: 999999 });
check('impossible score refused (422 score), nothing recorded', r.status === 422 && r.body.error === 'score');
r = await submit(A, { ...run({ sec: 60 }), distance: 99999, score: 99999 });
check('impossible distance refused (422 distance)', r.status === 422 && r.body.error === 'distance');
r = await call('POST', '/v1/runs', { playerId: A.playerId, token: 'x'.repeat(43), run: run() });
check('wrong sign-in refused (403)', r.status === 403);
r = await call('POST', '/v1/runs', { run: run() });
check('no sign-in at all refused (403)', r.status === 403);
r = await call('POST', '/v1/runs', { playerId: A.playerId, token: A.token, run: 'nonsense' });
check('malformed run refused (422)', r.status === 422 && r.body.error === 'malformed');
{
  const x = await worker.fetch(new Request('https://h.example/v1/runs', { method: 'POST', body: '{"playerId":' }), env);
  check('malformed JSON refused (400)', x.status === 400);
}
const s0 = clock + 3600 * 1000;
await submit(A, run({ sec: 60, start: s0 }));
r = await submit(A, run({ sec: 60, start: s0 + 20 * 1000 }));
check('a run overlapping another of the same driver is refused (409 overlap)', r.status === 409 && r.body.error === 'overlap');
const F = await driver('Foxtrot_6', 6);
const burst = [];
for (let i = 0; i < 32; i++) burst.push((await submit(F, run({ sec: 10 }))).status);
check('rate limit: 30 runs a minute per driver, then 429 (an offline queue can still catch up)', burst.slice(0, 30).every((x) => x === 200) && burst.slice(30).every((x) => x === 429), burst.join(''));

// ---- rename, deletion, privacy
await call('POST', '/v1/handles/rename', { handle: 'Alpha_Prime', playerId: A.playerId, token: A.token });
r = await call('POST', '/v1/leaderboard/me', { playerId: A.playerId, token: A.token });
check('rename shows on the leaderboard straight away (names come from the registry)', r.body.me.name === 'Alpha_Prime');
const cRank = (await call('POST', '/v1/leaderboard/me', { playerId: C.playerId, token: C.token })).body.me.rank;
r = await call('POST', '/v1/account/delete', { playerId: C.playerId, token: C.token, pin: PINS[3] });
const board = await call('GET', '/v1/leaderboard?limit=100&offset=0');
const left = ['leaderboard', 'run_submissions'].map((t) => env.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE player_id = ?`).get(C.playerId).n);
check('account deletion removes the driver from the leaderboard and deletes their run history', r.status === 200 && left.every((n) => n === 0)
  && !board.body.rows.some((x) => x.name === 'Charlie_3'), `was #${cRank}; rows left ${left}`);
check('…and the ranking closes the gap (no hole)', board.body.rows.every((x, i) => x.rank === i + 1));

// ---- an existing production database (3 tables) gets the new ones without losing anything
{
  const { readFileSync } = await import('node:fs');
  const old = d1(':memory:', { migrate: false });
  old.raw.exec(readFileSync(new URL('../backend/handles/migrations/0001_init.sql', import.meta.url), 'utf8'));
  const oenv = { DB: old, ALLOWED_ORIGINS: '*', PIN_PEPPER: env.PIN_PEPPER };
  const oc = async (method, path, body) => { const x = await worker.fetch(new Request('https://h.example' + path, { method, body: body ? JSON.stringify(body) : undefined }), oenv); return { status: x.status, body: await x.json() }; };
  const reg = await oc('POST', '/v1/handles', { handle: 'Old_Timer', playerId: 'old-0000-0000-0000-000000000001', pin: '4827' });
  await oc('POST', '/v1/save', { playerId: 'old-0000-0000-0000-000000000001', token: reg.body.token, bundle: '{"x":1}', progress: 5, baseRev: 0 });
  const h = await oc('GET', '/v1/health');
  const tabs = old.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((x) => x.name).join(',');
  check('existing v0.7 database: health adds the leaderboard tables (ready), players and saves untouched', h.body.ready && tabs === 'handles,leaderboard,run_submissions,saves,tokens'
    && old.raw.prepare('SELECT COUNT(*) AS n FROM saves').get().n === 1, tabs);
  const old2 = d1(':memory:', { migrate: false });
  old2.raw.exec(readFileSync(new URL('../backend/handles/migrations/0001_init.sql', import.meta.url), 'utf8'));
  const o2 = { DB: old2, ALLOWED_ORIGINS: '*', PIN_PEPPER: env.PIN_PEPPER };
  const reg2 = await (await worker.fetch(new Request('https://h.example/v1/handles', { method: 'POST', body: JSON.stringify({ handle: 'Old_Two', playerId: 'old-0000-0000-0000-000000000002', pin: '4827' }) }), o2)).json();
  const sub = await worker.fetch(new Request('https://h.example/v1/runs', { method: 'POST', body: JSON.stringify({ playerId: 'old-0000-0000-0000-000000000002', token: reg2.token, run: run() }) }), o2);
  check('…or the first submitted run creates them itself (no 500)', sub.status === 200 && (await sub.json()).accepted === true);
}

console.log(`\n${pass}/${pass + fail} passed  (${process.env.LONGDRIVE_WORKER === 'dist' ? 'dist/worker.js' : 'src/worker.js'} + real migrations on SQLite; not the deployed Cloudflare service)`);
process.exit(fail ? 1 : 0);
