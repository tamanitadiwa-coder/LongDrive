// Handle registry tests: the real worker code + real schema on SQLite
// (the same engine as Cloudflare D1). Run: node tests/backend_test.mjs
import { d1 } from '../backend/handles/dev-server.mjs';
import worker from '../backend/handles/src/worker.js';
import { validateHandle, normalizeHandle } from '../js/core/handle-rules.js';

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? '  [' + detail + ']' : ''}`); };

// ---- rules
const ok = (h) => validateHandle(h).ok;
check('valid names accepted', ['NightRider', 'Night_Rider', 'night.rider', 'Tadiwa', 'ZA-Racer9', 'abc', 'A234567890123456'].every(ok));
check('empty / short / long refused', !ok('') && !ok('   ') && !ok('ab') && !ok('A2345678901234567'));
check('spaces, emoji, symbols, non-ASCII refused', !ok('Night Rider') && !ok('Racer🔥') && !ok('Racer!') && !ok('Rénée') && !ok('<script>'));
check('must start with a letter; no trailing or doubled separators', !ok('9Lives') && !ok('_Racer') && !ok('Racer_') && !ok('Night__Rider') && !ok('a.-b'));
check('reserved names refused', !ok('Admin') && !ok('LongDrive') && !ok('Tamany_Tech') && !ok('support'));
check('offensive words refused, also with look-alike digits', !ok('Fuckface') && !ok('Sh1tRacer') && !ok('xXnaziXx'));
check('ordinary names that contain short bad-looking fragments are allowed', ok('Grape') && ok('Dickson') && ok('Peacock') && ok('Scotty'));
check('normalisation ignores case and separators', normalizeHandle('Night_Rider') === 'nightrider' && normalizeHandle('NIGHT.RIDER') === normalizeHandle('nightrider'));
check('messages are written for players', validateHandle('ab').message === 'At least 3 characters.');

// ---- server
const env = { DB: d1(), ALLOWED_ORIGINS: 'https://tamanitadiwa-coder.github.io' };
const call = async (method, path, body, origin = 'https://tamanitadiwa-coder.github.io') => {
  const r = await worker.fetch(new Request('https://h.example' + path, {
    method, headers: { 'Content-Type': 'application/json', Origin: origin }, body: body ? JSON.stringify(body) : undefined,
  }), env);
  return { status: r.status, body: r.status === 204 ? null : await r.json(), headers: r.headers };
};
const P1 = 'p1-0000-0000-0000-000000000001', P2 = 'p2-0000-0000-0000-000000000002', P3 = 'p3-0000-0000-0000-000000000003';

let r = await call('GET', '/v1/handles/NightRider');
check('availability: free name', r.status === 200 && r.body.available === true && r.body.norm === 'nightrider');
r = await call('POST', '/v1/handles', { handle: 'NightRider', playerId: P1 });
check('register: 201 with a rename token', r.status === 201 && r.body.handle === 'NightRider' && typeof r.body.token === 'string' && r.body.token.length >= 40);
const tok1 = r.body.token;
r = await call('GET', '/v1/handles/nightrider');
check('availability: now taken (case-insensitive)', r.status === 200 && r.body.available === false);
r = await call('POST', '/v1/handles', { handle: 'nightrider', playerId: P2 });
check('duplicate in different case refused (409 taken)', r.status === 409 && r.body.error === 'taken');
r = await call('POST', '/v1/handles', { handle: 'Night_Rider', playerId: P2 });
check('duplicate with separators refused (409 taken)', r.status === 409 && r.body.error === 'taken');
r = await call('POST', '/v1/handles', { handle: 'Other', playerId: P1 });
check('same device registering twice refused (player_exists → use rename)', r.status === 409 && r.body.error === 'player_exists');
r = await call('POST', '/v1/handles', { handle: 'Bad Name', playerId: P2 });
check('server re-validates (never trusts the game)', r.status === 400 && r.body.error === 'space');
r = await call('POST', '/v1/handles', { handle: 'Valid', playerId: 'x' });
check('bad player id refused', r.status === 400);
r = await call('GET', '/v1/handles/ad');
check('invalid name in availability check → 400 with message', r.status === 400 && r.body.message);

// simultaneous claims: 25 devices race for the same name in different spellings
const spell = ['Apex', 'apex', 'APEX', 'A.pex', 'Ap_ex'];
const racers = Array.from({ length: 25 }, (_, i) => call('POST', '/v1/handles', { handle: spell[i % 5], playerId: `race-${String(i).padStart(4, '0')}-xxxxxxxxxxxx` }));
const res = await Promise.all(racers);
const wins = res.filter((x) => x.status === 201).length, taken = res.filter((x) => x.status === 409 && x.body.error === 'taken').length;
check('25 simultaneous claims of one name: exactly one wins, 24 told "taken"', wins === 1 && taken === 24, `${wins} won, ${taken} taken`);
const rows = env.DB.raw.prepare("SELECT COUNT(*) AS n FROM handles WHERE norm = 'apex'").get().n;
check('…and the database holds it once', rows === 1);

// rename
r = await call('POST', '/v1/handles/rename', { handle: 'Night_Rider', playerId: P1, token: tok1 });
check('rename: own name in another style is fine (same player)', r.status === 200 && r.body.handle === 'Night_Rider');
r = await call('POST', '/v1/handles/rename', { handle: 'Midnight', playerId: P1, token: 'wrong' });
check('rename with a wrong token refused (403)', r.status === 403);
r = await call('POST', '/v1/handles/rename', { handle: 'Apex', playerId: P1, token: tok1 });
check('rename to a taken name refused (409), old name kept', r.status === 409 && (await call('GET', '/v1/handles/nightrider')).body.available === false);
r = await call('POST', '/v1/handles/rename', { handle: 'Midnight', playerId: P1, token: tok1 });
check('rename succeeds: new name held, old name released, still one row for the player', r.status === 200
  && (await call('GET', '/v1/handles/midnight')).body.available === false && (await call('GET', '/v1/handles/nightrider')).body.available === true
  && env.DB.raw.prepare('SELECT COUNT(*) AS n FROM handles WHERE player_id = ?').get(P1).n === 1);
r = await call('POST', '/v1/handles', { handle: 'NightRider', playerId: P3 });
check('a released name can be registered by someone else', r.status === 201);
r = await call('POST', '/v1/handles/rename', { handle: 'Zed', playerId: 'nobody-0000-0000-0000', token: 'x' });
check('rename for an unknown player → 404', r.status === 404);

// transport
r = await call('OPTIONS', '/v1/handles');
check('CORS preflight allowed for the game origin', r.status === 204 && r.headers.get('Access-Control-Allow-Origin') === 'https://tamanitadiwa-coder.github.io');
r = await call('GET', '/v1/handles/Someone', null, 'https://evil.example');
check('other websites get no CORS permission', !r.headers.get('Access-Control-Allow-Origin'));
r = await worker.fetch(new Request('https://h.example/v1/handles', { method: 'POST', body: '{not json', headers: { Origin: 'x' } }), env);
check('malformed body → 400, not a crash', r.status === 400);
r = await worker.fetch(new Request('https://h.example/v1/handles', { method: 'POST', body: JSON.stringify({ handle: 'Aaa', playerId: P2, pad: 'x'.repeat(5000) }) }), env);
check('oversized body refused', r.status === 400);
const tokens = env.DB.raw.prepare('SELECT token_hash FROM handles').all();
check('tokens are stored only as SHA-256 hashes', tokens.every((t) => /^[0-9a-f]{64}$/.test(t.token_hash)) && !tokens.some((t) => t.token_hash === tok1));

console.log(`\n${pass}/${pass + fail} passed  (real worker + real schema on SQLite; not the deployed Cloudflare service)`);
process.exit(fail ? 1 : 0);
