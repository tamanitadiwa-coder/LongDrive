// LongDrive registry — end-to-end check of a RUNNING Worker, over HTTP only.
//
// Used by:
//   • check.html (open it on the iPhone after deploying: it tests the real
//     deployed Worker from the game's own website, so CORS is tested too)
//   • tests/live_test.mjs (Node; Cloudflare's local runtime via `wrangler dev`,
//     or the deployed Worker: LONGDRIVE_API=https://… node tests/live_test.mjs)
//
// It creates two throwaway drivers (names starting "Chk"), checks every
// promise the game relies on, then deletes the first — which also removes
// its test runs from the public leaderboard. The second is used for
// the wrong-PIN lock, so it stays locked and can't be deleted; it holds no
// progress and its name is random. Nothing a real player owns is touched.

import { validateHandle } from '../src/handle-rules.js';
import { distanceAt } from '../src/run-rules.js';

const rnd = (n) => Array.from({ length: n }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 31)]).join('');
function testName() {
  for (;;) { const h = 'Chk_' + rnd(8); if (validateHandle(h).ok) return h; }
}
const pid = () => `chk-${rnd(8)}-${rnd(4)}-${rnd(4)}-${rnd(12)}`;
const bundle = (dist, tag = '') => JSON.stringify({ app: 'LongDrive', kind: 'progress', format: 1, save: `{"career":{"distance":${dist}}}`, sum: 'test', tag });

/**
 * runChecks(api, { origin, onResult }) → { passed, failed, results: [{ name, ok, detail }] }
 * origin: sent as the Origin header where the platform allows it (Node); a
 * browser always sends its own.
 */
export async function runChecks(api, { origin = '', onResult = () => {} } = {}) {
  api = String(api).replace(/\/+$/, '');
  const results = [];
  const check = (name, ok, detail = '') => { const r = { name, ok: !!ok, detail: String(detail || '') }; results.push(r); onResult(r); return !!ok; };
  async function call(method, path, body) {
    const headers = body ? { 'Content-Type': 'application/json' } : {};
    if (origin) headers.Origin = origin;
    const res = await fetch(api + path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    let j = {};
    try { j = await res.json(); } catch (_) {}
    return { status: res.status, body: j, headers: res.headers };
  }

  try {
    // ---- 1. reachable + set up
    let r = await call('GET', '/v1/health');
    if (!check('Worker reachable (health)', r.status === 200 && r.body.ok === true, `HTTP ${r.status}`)) return done();
    const pinOk = r.body.pin !== undefined ? r.body.pin === true : r.body.ready === true;
    const pinWhy = {
      missing: `the deployed version${r.body.version ? ' ' + r.body.version : ''} has no PIN_PEPPER — the secret isn’t attached to the version that is live`,
      not_text: 'PIN_PEPPER is not a plain Secret (e.g. a Secrets Store binding) — it must be type “Secret”',
      too_short: 'PIN_PEPPER is shorter than 20 characters',
      example_value: 'PIN_PEPPER is still the example text',
    }[r.body.pinProblem] || 'add PIN_PEPPER under Settings → Variables and Secrets (type Secret)';
    if (!check('PIN secret is set (PIN_PEPPER)', pinOk, pinOk ? '' : pinWhy)) return done();
    if (r.body.db !== undefined) {
      const why = { no_binding: 'the Worker has no D1 binding named DB', missing_tables: 'the tables could not be created', error: 'the database could not be read — see the Worker logs' }[r.body.db] || r.body.db;
      if (!check('database connected and its tables ready (DB)', r.body.db === 'ok', r.body.db === 'ok' ? '' : why)) return done();
    }
    if (!check('ready to claim names', r.body.ready === true)) return done();
    if (origin) check('the game’s website is allowed to call it (CORS)', r.headers.get('Access-Control-Allow-Origin') === origin, r.headers.get('Access-Control-Allow-Origin') || 'no header');

    // ---- 2. names
    const A = testName(), P = pid();
    r = await call('POST', '/v1/handles', { handle: 'Bad Name', playerId: P, pin: '4827' });
    check('server refuses invalid names', r.status === 400);
    r = await call('POST', '/v1/handles', { handle: A, playerId: P, pin: '1234' });
    check('server refuses an easy PIN (1234)', r.status === 400 && r.body.error === 'pin_easy');
    r = await call('POST', '/v1/handles', { handle: A, playerId: P, pin: '4827' });
    if (!check('claim a name with a PIN', r.status === 201 && r.body.token, `HTTP ${r.status}`)) return done();
    let tok = r.body.token;
    check('the PIN is not echoed back', !JSON.stringify(r.body).includes('4827'));
    r = await call('POST', '/v1/handles', { handle: A.toUpperCase(), playerId: pid(), pin: '5038' });
    check('the same name in other capitals is refused for everyone else (409 taken)', r.status === 409 && r.body.error === 'taken');
    r = await call('GET', '/v1/handles/' + encodeURIComponent(A.replace('_', '.')));
    check('availability check agrees (separators ignored)', r.status === 200 && r.body.available === false);

    // ---- 3. progress: newer server copies are never overwritten
    r = await call('POST', '/v1/save', { playerId: P, token: tok, bundle: bundle(5000), progress: 5000, baseRev: 0 });
    check('upload progress', r.status === 200 && r.body.rev === 1, `HTTP ${r.status}`);
    r = await call('POST', '/v1/save', { playerId: P, token: tok, bundle: bundle(9000), progress: 9000, baseRev: 0 });
    check('a phone holding an OLD revision is refused (even with more progress) and gets the newer server copy',
      r.status === 409 && r.body.error === 'stale' && r.body.bundle === bundle(5000));
    r = await call('POST', '/v1/save', { playerId: P, token: tok, bundle: bundle(3000), progress: 3000, baseRev: 1 });
    check('a copy with LESS progress never replaces one with more', r.status === 409 && r.body.error === 'behind');
    const race = await Promise.all([6100, 6200].map((d) => call('POST', '/v1/save', { playerId: P, token: tok, bundle: bundle(d), progress: d, baseRev: 1 })));
    check('two phones uploading at the same instant: exactly one is written, the other must merge first',
      race.filter((x) => x.status === 200).length === 1 && race.filter((x) => x.status === 409).length === 1, race.map((x) => x.status).join(' / '));
    r = await call('POST', '/v1/save', { playerId: P, token: 'x'.repeat(43), bundle: bundle(9999), progress: 9999, baseRev: 2 });
    check('upload with a wrong sign-in refused', r.status === 403);
    r = await call('POST', '/v1/load', { playerId: P, token: tok });
    check('download progress (signed-in phone)', r.status === 200 && r.body.rev === 2 && /61|62/.test(r.body.bundle || ''));

    // ---- 4. a phone that lost everything signs back in
    r = await call('POST', '/v1/restore', { handle: A, pin: '9999' });
    check('wrong PIN refused, tries left shown', r.status === 403 && r.body.triesLeft === 4 && !r.body.token && !r.body.bundle);
    r = await call('POST', '/v1/restore', { handle: A.toLowerCase(), pin: '4827' });
    const tok2 = r.body.token;
    check('right PIN: same player, its progress, a new sign-in for this phone', r.status === 200 && r.body.playerId === P && tok2 && tok2 !== tok && /61|62/.test(r.body.bundle || ''));
    r = await call('POST', '/v1/pin', { playerId: P, token: tok2, pin: '3141' });
    check('change PIN from a signed-in phone', r.status === 200);
    const oldPin = await call('POST', '/v1/restore', { handle: A, pin: '4827' });
    const newPin = await call('POST', '/v1/restore', { handle: A, pin: '3141' });
    check('…old PIN stops working, new one works', oldPin.status === 403 && newPin.status === 200);

    // ---- 5. wrong-PIN lock (second driver, left locked afterwards)
    const B = testName(), PB = pid();
    r = await call('POST', '/v1/handles', { handle: B, playerId: PB, pin: '2580' });
    const tokB = r.body.token;
    let last = null;
    for (const p of ['1111', '2222', '3333', '4444', '5555']) last = await call('POST', '/v1/restore', { handle: B, pin: p });
    check('5 wrong PINs lock the name (about 15 minutes)', last.status === 429 && last.body.retryAfterSec > 800, `HTTP ${last.status}`);
    r = await call('POST', '/v1/restore', { handle: B, pin: '2580' });
    check('…while locked even the right PIN is refused', r.status === 429 && !r.body.token);
    r = await call('POST', '/v1/load', { playerId: PB, token: tokB });
    check('…a phone already signed in keeps working during a lock', r.status === 200);

    // ---- 6. leaderboard (v0.8.0): the test driver's runs, then removed with the account
    const lbRun = (sec, extra = {}) => {
      const start = Date.now() - 6 * 3600 * 1000 + Math.floor(sec * 997) + (extra.offsetMs || 0);
      const distance = Math.floor(distanceAt(sec));
      return { id: start.toString(36) + '-' + rnd(6), distance, score: distance, timeSec: sec, endedAt: start + Math.ceil(sec * 1000) + 40, nearMisses: 0, bestCombo: 0, car: 'coupe' };
    };
    const tok3 = newPin.body.token || tok2;
    const r1 = lbRun(45, { offsetMs: 0 }), r2 = lbRun(20, { offsetMs: 3600 * 1000 });
    r = await call('POST', '/v1/runs', { playerId: P, token: tok3, run: r1 });
    if (r.status === 404) {
      check('leaderboard API present (deploy the v0.8.0 Worker)', false, 'HTTP 404 — the deployed Worker is older than the game');
    } else {
      check('leaderboard: a genuine run is accepted and ranked by the server', r.status === 200 && r.body.accepted && r.body.after && r.body.after.rank >= 1, `HTTP ${r.status} ${r.body.error || ''}`);
      const rank1 = r.body.after && r.body.after.rank;
      r = await call('POST', '/v1/runs', { playerId: P, token: tok3, run: r1 });
      check('leaderboard: the same run again is not counted twice', r.status === 200 && r.body.duplicate === true);
      r = await call('POST', '/v1/runs', { playerId: P, token: tok3, run: r2 });
      check('leaderboard: a shorter run never lowers the record', r.status === 200 && r.body.accepted && !r.body.improvedDistance && r.body.after.distance === r1.distance);
      r = await call('POST', '/v1/runs', { playerId: P, token: tok3, run: { ...lbRun(30, { offsetMs: 7200 * 1000 }), score: 999999 } });
      check('leaderboard: an impossible score is refused (422)', r.status === 422);
      r = await call('POST', '/v1/runs', { playerId: P, token: 'x'.repeat(43), run: lbRun(30, { offsetMs: 9000 * 1000 }) });
      check('leaderboard: a run without a valid sign-in is refused (403)', r.status === 403);
      r = await call('POST', '/v1/leaderboard/me', { playerId: P, token: tok3 });
      check('leaderboard: my position', r.status === 200 && r.body.me && r.body.me.name === A && r.body.me.rank === rank1, r.body.me ? `#${r.body.me.rank} of ${r.body.total}` : `HTTP ${r.status}`);
      r = await call('GET', '/v1/leaderboard?limit=' + (90 + Math.floor(Math.random() * 9)));
      const keys = (r.body.rows || []).every((x) => Object.keys(x).sort().join() === 'car,distance,name,rank,runs,score');
      check('leaderboard: public list loads with names and numbers only (no ids, tokens or PINs)', r.status === 200 && Array.isArray(r.body.rows) && keys
        && !JSON.stringify(r.body).includes(P) && !JSON.stringify(r.body).includes(tok3), `${(r.body.rows || []).length} rows, ${r.body.total} drivers`);
    }

    // ---- 7. clean up the first driver
    r = await call('POST', '/v1/account/delete', { playerId: P, token: tok, pin: '3141' });
    check('delete account (sign-in + PIN): removed', r.status === 200);
    r = await call('GET', '/v1/handles/' + encodeURIComponent(A));
    check('…the name is free again', r.status === 200 && r.body.available === true);
    r = await call('GET', '/v1/leaderboard?limit=' + (80 + Math.floor(Math.random() * 9)));
    check('…and the test driver is gone from the public leaderboard', r.status === 200 && !(r.body.rows || []).some((x) => x.name === A));
  } catch (e) {
    check('no network or server errors', false, e && e.message ? e.message : String(e));
  }
  return done();

  function done() {
    const failed = results.filter((x) => !x.ok).length;
    return { passed: results.length - failed, failed, results };
  }
}
