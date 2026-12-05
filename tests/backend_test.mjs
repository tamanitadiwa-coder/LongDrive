// Handle registry tests: the real worker code + real schema on SQLite
// (the same engine as Cloudflare D1). Run: node tests/backend_test.mjs
import { d1 } from '../backend/handles/dev-server.mjs';
const { default: worker } = await import(process.env.LONGDRIVE_WORKER === 'dist' ? '../backend/handles/dist/worker.js' : '../backend/handles/src/worker.js');
import { validateHandle, normalizeHandle, validatePin } from '../js/core/handle-rules.js';

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? '  [' + detail + ']' : ''}`); };

// ---- the Worker's own copy of the rules must match the game's exactly
{
  const { readFileSync } = await import('node:fs');
  const game = readFileSync(new URL('../js/core/handle-rules.js', import.meta.url), 'utf8');
  const worker = readFileSync(new URL('../backend/handles/src/handle-rules.js', import.meta.url), 'utf8');
  check('backend/handles/src/handle-rules.js is an exact copy of js/core/handle-rules.js (plus its 3-line header)',
    worker.split('\n').slice(3).join('\n') === game, 'run: tools/sync-handle-rules.sh');
}
{
  const { readFileSync } = await import('node:fs');
  const { readdirSync } = await import('node:fs');
  const dir = new URL('../backend/handles/migrations/', import.meta.url);
  const mig = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
  const { SCHEMA_SQL } = await import('../backend/handles/src/schema.js');
  check('src/schema.js embeds every migration (0001, 0002) exactly', SCHEMA_SQL === mig, 'run: tools/sync-schema.sh');
}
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
const PEPPER = 'test-pepper-0123456789abcdef0123456789abcdef';
const env = { DB: d1(), ALLOWED_ORIGINS: 'https://tamanitadiwa-coder.github.io', PIN_PEPPER: PEPPER };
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
r = await call('POST', '/v1/save', { playerId: P1, token: tok1, bundle: bundle(5000), progress: 5000, baseRev: 0 });
check('upload progress with the device token', r.status === 200 && r.body.rev === 1);
r = await call('POST', '/v1/save', { playerId: P1, token: 'x'.repeat(43), bundle: bundle(9000), progress: 9000, baseRev: 1 });
check('upload with a wrong token refused (403), nothing changed', r.status === 403 && env.DB.raw.prepare('SELECT progress FROM saves WHERE player_id = ?').get(P1).progress === 5000);
r = await call('POST', '/v1/save', { playerId: P1, token: tok1, bundle: bundle(9000), progress: 9000, baseRev: 0 });
check('a phone that hasn’t merged the latest server copy (old baseRev) is refused — even with MORE progress — and gets the server copy',
  r.status === 409 && r.body.error === 'stale' && r.body.bundle === bundle(5000) && r.body.rev === 1 && env.DB.raw.prepare('SELECT progress FROM saves WHERE player_id = ?').get(P1).progress === 5000);
r = await call('POST', '/v1/save', { playerId: P1, token: tok1, bundle: bundle(9000), progress: 9000 });
check('an upload with no revision at all is refused the same way', r.status === 409 && r.body.error === 'stale');
r = await call('POST', '/v1/save', { playerId: P1, token: tok1, bundle: bundle(3000), progress: 3000, baseRev: 1 });
check('an older copy never replaces one with more progress, even with the right revision (409 behind)', r.status === 409 && r.body.error === 'behind' && r.body.bundle === bundle(5000));
// two phones upload at the same moment from the same revision: exactly one wins, the other must merge
const race = await Promise.all([6100, 6200, 6300].map((d) => call('POST', '/v1/save', { playerId: P1, token: tok1, bundle: bundle(d), progress: d, baseRev: 1 })));
check('simultaneous uploads from the same revision: exactly one is written, the others told to merge first',
  race.filter((x) => x.status === 200).length === 1 && race.filter((x) => x.status === 409 && x.body.error === 'stale').length === 2
  && env.DB.raw.prepare('SELECT rev FROM saves WHERE player_id = ?').get(P1).rev === 2, race.map((x) => x.status).join(','));
const won = env.DB.raw.prepare('SELECT bundle FROM saves WHERE player_id = ?').get(P1).bundle;
env.DB.raw.prepare('UPDATE saves SET bundle = ?, progress = 5000, rev = 1 WHERE player_id = ?').run(bundle(5000), P1); // back to the earlier state for the next checks
check('(the winner of the race was one of the three copies)', [6100, 6200, 6300].some((d) => won === bundle(d)));
r = await call('POST', '/v1/save', { playerId: P1, token: tok1, bundle: 'x'.repeat(70 * 1024), progress: 9e9, baseRev: 1 });
check('oversized progress copy refused', r.status === 400);
// a wiped phone: sign back in with name + PIN
r = await call('POST', '/v1/restore', { handle: 'MIDNIGHT', pin: '4827' });
const tok2 = r.body.token;
check('restore with name (any case) + right PIN: same player, new device token, progress returned',
  r.status === 200 && r.body.playerId === P1 && r.body.handle === 'Midnight' && tok2 && tok2 !== tok1 && r.body.bundle === bundle(5000));
r = await call('POST', '/v1/save', { playerId: P1, token: tok2, bundle: bundle(6000), progress: 6000, baseRev: 1 });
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
// the secret pepper: a stolen database alone can't be used to try PINs
{
  const row = env.DB.raw.prepare('SELECT pin_salt, pin_hash FROM handles WHERE player_id = ?').get(P1);
  const { createHash, createHmac } = await import('node:crypto');
  const plain = createHash('sha256').update(`${row.pin_salt}:3141`).digest('hex');
  const withPepper = createHmac('sha256', PEPPER).update(`${row.pin_salt}:3141`).digest('hex');
  check('PIN hash is HMAC-SHA256 with the Worker secret: not reproducible from the database alone', row.pin_hash === withPepper && row.pin_hash !== plain);
  let found = 0;
  for (let i = 0; i < 10000; i++) if (createHash('sha256').update(`${row.pin_salt}:${String(i).padStart(4, '0')}`).digest('hex') === row.pin_hash) found++;
  check('…trying all 10,000 PINs against a stolen database (without the secret) finds nothing', found === 0);
}
const noPep = { DB: env.DB, ALLOWED_ORIGINS: '*' };
const np = async (path, body) => { const x = await worker.fetch(new Request('https://h.example' + path, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined }), noPep); return { status: x.status, body: await x.json() }; };
r = await np('/v1/health');
check('health shows when the PIN secret is missing (ready: false)', r.status === 200 && r.body.ok === true && r.body.ready === false);
r = await np('/v1/handles', { handle: 'NoSecret', playerId: P2, pin: '5038' });
const r2 = await np('/v1/restore', { handle: 'Midnight', pin: '3141' });
check('without the secret the Worker refuses to claim names or check PINs (no weak fallback)', r.status === 503 && r2.status === 503);
check('health: ready when the secret is set', (await call('GET', '/v1/health')).body.ready === true);
{
  const ex = { DB: env.DB, ALLOWED_ORIGINS: '*', PIN_PEPPER: 'paste-a-long-random-secret-here' };
  const x = await worker.fetch(new Request('https://h.example/v1/health'), ex);
  check('the public example value is never accepted as the secret (left unchanged by mistake → not ready)', (await x.json()).ready === false);
  const short = await worker.fetch(new Request('https://h.example/v1/health'), { ...ex, PIN_PEPPER: 'short-secret' });
  const sj = await short.json();
  check('a too-short secret is not accepted either — health says why (pinProblem: too_short), never the value', sj.ready === false && sj.pinProblem === 'too_short' && !JSON.stringify(sj).includes('short-secret'));
  const exj = await (await worker.fetch(new Request('https://h.example/v1/health'), ex)).json();
  check('…example value → pinProblem: example_value', exj.pinProblem === 'example_value');
  const miss = await (await worker.fetch(new Request('https://h.example/v1/health'), { DB: env.DB, ALLOWED_ORIGINS: '*' })).json();
  check('…no PIN_PEPPER on this version → pinProblem: missing', miss.pin === false && miss.pinProblem === 'missing');
  const obj = await (await worker.fetch(new Request('https://h.example/v1/health'), { DB: env.DB, ALLOWED_ORIGINS: '*', PIN_PEPPER: { get: async () => 'x'.repeat(40) } })).json();
  check('…a Secrets Store-style binding (an object, not text) → pinProblem: not_text', obj.pinProblem === 'not_text');
  const ver = await (await worker.fetch(new Request('https://h.example/v1/health'), { ...env, CF_VERSION_METADATA: { id: 'cba9968a-1111-2222-3333-444455556666' } })).json();
  check('health names the deployed version that answered (first 8 characters)', ver.version === 'cba9968a' && ver.ready === true && !('pinProblem' in ver));
}
// ---- a deployed database whose migration never ran (the HTTP 500 seen on the first deploy)
{
  const logs = [];
  const orig = { error: console.error, warn: console.warn };
  console.error = (...a) => logs.push(a.join(' ')); console.warn = (...a) => logs.push(a.join(' '));
  try {
    const bare = { DB: d1(':memory:', { migrate: false }), ALLOWED_ORIGINS: '*', PIN_PEPPER: PEPPER };
    const go = async (path, body) => { const x = await worker.fetch(new Request('https://h.example' + path, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined }), bare); return { status: x.status, body: await x.json() }; };
    let x = await go('/v1/handles', { handle: 'First_Driver', playerId: 'fresh-0000-0000-0000-000000000001', pin: '4827' });
    check('tables missing: the FIRST claim still works — the Worker creates the tables from the migration and retries (201, not 500)', x.status === 201 && x.body.token, `HTTP ${x.status}`);
    const tabs = bare.DB.raw.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','index') AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name).join(',');
    check('…exactly the migrations’ tables and indexes were created', tabs === 'handles,leaderboard,leaderboard_rank,run_submissions,run_submissions_recv,run_submissions_time,saves,tokens,tokens_player', tabs);
    x = await go('/v1/handles', { handle: 'first.driver', playerId: 'fresh-0000-0000-0000-000000000002', pin: '5038' });
    check('…and uniqueness holds on the self-created tables', x.status === 409 && x.body.error === 'taken');
    check('the repair is logged, and no log line contains a PIN', logs.some((l) => /tables missing/.test(l)) && !logs.some((l) => /4827|5038/.test(l)), logs.join(' | ').slice(0, 200));
    const bare2 = { DB: d1(':memory:', { migrate: false }), ALLOWED_ORIGINS: '*', PIN_PEPPER: PEPPER };
    let h = await (await worker.fetch(new Request('https://h.example/v1/health'), bare2)).json();
    check('health on an empty database creates the tables and then reports db: ok, ready: true', h.ready === true && h.db === 'ok' && h.pin === true, JSON.stringify(h));
    h = await (await worker.fetch(new Request('https://h.example/v1/health'), { ALLOWED_ORIGINS: '*', PIN_PEPPER: PEPPER })).json();
    check('health without a DB binding: ready: false, db: "no_binding" (no false "ready")', h.ready === false && h.db === 'no_binding' && h.pin === true, JSON.stringify(h));
    const nb = await worker.fetch(new Request('https://h.example/v1/handles', { method: 'POST', body: JSON.stringify({ handle: 'Lost_One', playerId: 'fresh-0000-0000-0000-000000000003', pin: '4827' }) }), { ALLOWED_ORIGINS: '*', PIN_PEPPER: PEPPER });
    check('claim without a DB binding: a clean 500 (logged), never a crash', nb.status === 500 && logs.some((l) => /request failed/.test(l)));
  } finally { console.error = orig.error; console.warn = orig.warn; }
}
check('health on a healthy database: { ok, ready, pin, db: "ok" }', JSON.stringify((await call('GET', '/v1/health')).body) === JSON.stringify({ ok: true, ready: true, pin: true, db: 'ok' }));
// delete an account
{
  let x = await call('POST', '/v1/handles', { handle: 'Temp_Driver', playerId: 'tmp1-0000-0000-0000-000000000009', pin: '2580' });
  const t = x.body.token;
  await call('POST', '/v1/save', { playerId: 'tmp1-0000-0000-0000-000000000009', token: t, bundle: bundle(10), progress: 10, baseRev: 0 });
  x = await call('POST', '/v1/account/delete', { playerId: 'tmp1-0000-0000-0000-000000000009', token: t, pin: '9999' });
  check('delete account with the wrong PIN refused', x.status === 403 && (await call('GET', '/v1/handles/temp_driver')).body.available === false);
  x = await call('POST', '/v1/account/delete', { playerId: 'tmp1-0000-0000-0000-000000000009', token: t, pin: '2580' });
  const left = ['handles', 'tokens', 'saves'].map((tb) => env.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${tb} WHERE player_id = ?`).get('tmp1-0000-0000-0000-000000000009').n);
  check('delete account (device + PIN): name free again, progress and sign-ins gone', x.status === 200 && (await call('GET', '/v1/handles/temp_driver')).body.available === true && left.every((n) => n === 0), left.join(','));
}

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

console.log(`\n${pass}/${pass + fail} passed  (${process.env.LONGDRIVE_WORKER === 'dist' ? 'single-file bundle dist/worker.js' : 'src/worker.js'} + real migrations on SQLite; not the deployed Cloudflare service)`);
process.exit(fail ? 1 : 0);
