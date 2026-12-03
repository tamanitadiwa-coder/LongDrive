// Handle registry tests: the real worker code + real schema on SQLite
// (the same engine as Cloudflare D1). Run: node tests/backend_test.mjs
import { d1 } from '../backend/handles/dev-server.mjs';
import worker from '../backend/handles/src/worker.js';
import { validateHandle, normalizeHandle, validatePin } from '../js/core/handle-rules.js';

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
const pinOk = (p) => validatePin(p).ok;
check('PIN: exactly 4 digits', pinOk('4827') && pinOk('0947') && !pinOk('482') && !pinOk('48271') && !pinOk('48a7') && !pinOk(''));
check('PIN: the ones people guess first are refused (same digit, runs, pairs)', !pinOk('0000') && !pinOk('1234') && !pinOk('9876') && !pinOk('1212') && !pinOk('7777'));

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
r = await call('POST', '/v1/handles', { handle: 'NightRider', playerId: P1, pin: '4827' });
check('register: 201 with a device token', r.status === 201 && r.body.handle === 'NightRider' && typeof r.body.token === 'string' && r.body.token.length >= 40);
const tok1 = r.body.token;
r = await call('GET', '/v1/handles/nightrider');
check('availability: now taken (case-insensitive)', r.status === 200 && r.body.available === false);
r = await call('POST', '/v1/handles', { handle: 'nightrider', playerId: P2, pin: '5038' });
check('duplicate in different case refused (409 taken)', r.status === 409 && r.body.error === 'taken');
r = await call('POST', '/v1/handles', { handle: 'Night_Rider', playerId: P2, pin: '5038' });
check('duplicate with separators refused (409 taken)', r.status === 409 && r.body.error === 'taken');
r = await call('POST', '/v1/handles', { handle: 'Other', playerId: P1, pin: '5038' });
check('same device registering twice refused (player_exists → use rename)', r.status === 409 && r.body.error === 'player_exists');
r = await call('POST', '/v1/handles', { handle: 'Bad Name', playerId: P2, pin: '5038' });
check('server re-validates (never trusts the game)', r.status === 400 && r.body.error === 'space');
r = await call('POST', '/v1/handles', { handle: 'Valid', playerId: 'x', pin: '5038' });
check('bad player id refused', r.status === 400);
r = await call('POST', '/v1/handles', { handle: 'NoPin', playerId: P2 });
check('claiming a name without a PIN is refused', r.status === 400 && r.body.error === 'pin_empty');
r = await call('POST', '/v1/handles', { handle: 'EasyPin', playerId: P2, pin: '1234' });
check('an easy PIN is refused by the server too', r.status === 400 && r.body.error === 'pin_easy');
r = await call('GET', '/v1/handles/ad');
check('invalid name in availability check → 400 with message', r.status === 400 && r.body.message);

// simultaneous claims: 25 devices race for the same name in different spellings
const spell = ['Apex', 'apex', 'APEX', 'A.pex', 'Ap_ex'];
const racers = Array.from({ length: 25 }, (_, i) => call('POST', '/v1/handles', { handle: spell[i % 5], playerId: `race-${String(i).padStart(4, '0')}-xxxxxxxxxxxx`, pin: '5038' }));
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
r = await call('POST', '/v1/handles', { handle: 'NightRider', playerId: P3, pin: '6150' });
check('a released name can be registered by someone else', r.status === 201);
r = await call('POST', '/v1/handles/rename', { handle: 'Zed', playerId: 'nobody-0000-0000-0000', token: 'x' });
check('rename for an unknown player → refused', r.status === 403);

// ---- cloud progress, restore with PIN, lockout
const bundle = (dist, extra = '') => JSON.stringify({ app: 'LongDrive', kind: 'progress', save: `{"career":{"distance":${dist}}}`, extra });
r = await call('POST', '/v1/load', { playerId: P1, token: tok1 });
check('load before any upload: signed in, no copy yet', r.status === 200 && r.body.bundle === null && r.body.handle === 'Midnight');
r = await call('POST', '/v1/save', { playerId: P1, token: tok1, bundle: bundle(5000), progress: 5000 });
check('upload progress with the device token', r.status === 200 && r.body.rev === 1);
r = await call('POST', '/v1/save', { playerId: P1, token: 'x'.repeat(43), bundle: bundle(9000), progress: 9000 });
check('upload with a wrong token refused (403), nothing changed', r.status === 403 && env.DB.raw.prepare('SELECT progress FROM saves WHERE player_id = ?').get(P1).progress === 5000);
r = await call('POST', '/v1/save', { playerId: P1, token: tok1, bundle: bundle(3000), progress: 3000 });
check('an older copy never replaces one with more progress (409 behind + server copy)', r.status === 409 && r.body.error === 'behind' && r.body.bundle === bundle(5000));
r = await call('POST', '/v1/save', { playerId: P1, token: tok1, bundle: 'x'.repeat(70 * 1024), progress: 9e9 });
check('oversized progress copy refused', r.status === 400);
// a wiped phone: sign back in with name + PIN
r = await call('POST', '/v1/restore', { handle: 'MIDNIGHT', pin: '4827' });
const tok2 = r.body.token;
check('restore with name (any case) + right PIN: same player, new device token, progress returned',
  r.status === 200 && r.body.playerId === P1 && r.body.handle === 'Midnight' && tok2 && tok2 !== tok1 && r.body.bundle === bundle(5000));
r = await call('POST', '/v1/save', { playerId: P1, token: tok2, bundle: bundle(6000), progress: 6000 });
const r1 = await call('POST', '/v1/load', { playerId: P1, token: tok1 });
check('both devices stay signed in and see the same progress', r.status === 200 && r1.status === 200 && r1.body.bundle === bundle(6000) && r1.body.rev === 2);
r = await call('POST', '/v1/restore', { handle: 'Nobody_Here', pin: '4827' });
check('restore: unknown name → 404', r.status === 404);
const tries = [];
for (let i = 0; i < 5; i++) tries.push(await call('POST', '/v1/restore', { handle: 'Midnight', pin: String(5000 + i) }));
check('wrong PINs: told how many tries are left, then locked after 5', tries.slice(0, 4).every((t, i) => t.status === 403 && t.body.triesLeft === 4 - i) && tries[4].status === 429 && tries[4].body.retryAfterSec > 800);
r = await call('POST', '/v1/restore', { handle: 'Midnight', pin: '4827' });
check('while locked even the right PIN is refused (no guessing through the lock)', r.status === 429 && !r.body.token);
env.DB.raw.prepare('UPDATE handles SET locked_until = 0 WHERE player_id = ?').run(P1); // 15 minutes pass
for (let i = 0; i < 5; i++) r = await call('POST', '/v1/restore', { handle: 'Midnight', pin: String(6000 + i) });
check('5 more wrong PINs in a row: locked for 24 hours', r.status === 429 && r.body.retryAfterSec > 23 * 3600);
env.DB.raw.prepare('UPDATE handles SET locked_until = 0 WHERE player_id = ?').run(P1); // a day passes
r = await call('POST', '/v1/restore', { handle: 'Midnight', pin: '4827' });
check('after the lock, the right PIN works and the count resets', r.status === 200 && env.DB.raw.prepare('SELECT pin_fails FROM handles WHERE player_id = ?').get(P1).pin_fails === 0);
r = await call('POST', '/v1/pin', { playerId: P1, token: tok1, pin: '3141' });
const old = await call('POST', '/v1/restore', { handle: 'Midnight', pin: '4827' });
const neu = await call('POST', '/v1/restore', { handle: 'Midnight', pin: '3141' });
check('change PIN from a signed-in device: old PIN stops working, new one works', r.status === 200 && old.status === 403 && neu.status === 200);
r = await call('POST', '/v1/pin', { playerId: P1, token: 'nope-nope-nope-nope-nope', pin: '3141' });
check('changing the PIN needs a signed-in device', r.status === 403);
const pins = env.DB.raw.prepare('SELECT pin_hash, pin_salt FROM handles').all();
check('PINs are stored only salted + hashed', pins.every((x) => /^[0-9a-f]{64}$/.test(x.pin_hash) && x.pin_salt.length >= 16) && !JSON.stringify(pins).includes('3141'));

// transport
r = await call('OPTIONS', '/v1/handles');
check('CORS preflight allowed for the game origin', r.status === 204 && r.headers.get('Access-Control-Allow-Origin') === 'https://tamanitadiwa-coder.github.io');
r = await call('GET', '/v1/handles/Someone', null, 'https://evil.example');
check('other websites get no CORS permission', !r.headers.get('Access-Control-Allow-Origin'));
r = await worker.fetch(new Request('https://h.example/v1/handles', { method: 'POST', body: '{not json', headers: { Origin: 'x' } }), env);
check('malformed body → 400, not a crash', r.status === 400);
r = await worker.fetch(new Request('https://h.example/v1/handles', { method: 'POST', body: JSON.stringify({ handle: 'Aaa', playerId: P2, pad: 'x'.repeat(5000) }) }), env);
check('oversized body refused', r.status === 400);
const tokens = env.DB.raw.prepare('SELECT token_hash FROM tokens').all();
check('tokens are stored only as SHA-256 hashes', tokens.every((t) => /^[0-9a-f]{64}$/.test(t.token_hash)) && !tokens.some((t) => t.token_hash === tok1));

console.log(`\n${pass}/${pass + fail} passed  (real worker + real schema on SQLite; not the deployed Cloudflare service)`);
process.exit(fail ? 1 : 0);
