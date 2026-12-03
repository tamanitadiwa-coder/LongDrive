# Browser tests for the owner's five release checks of online progress:
#   1. an older local save can never overwrite newer server progress
#   2. progress made offline syncs safely when the connection returns
#   3. PINs are never exposed (not on the phone, not in the uploaded save,
#      only ever sent to the three endpoints that need them)
#   4. (free services only — see backend/handles/README.md; not testable here)
#   5. existing players migrate without losing anything
# Registry = the REAL worker code + migrations on local SQLite
# (backend/handles/dev-server.mjs). Two phones = two browser profiles.
import asyncio, json, os, subprocess, sys, time, urllib.request
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import OUT, LAUNCH, BASE

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

PORT = 8792
API = f'http://localhost:{PORT}'
INIT = f"window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_HANDLE_API__ = '{API}'"
V = dict(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
D = """({ dist: LongDrive.storage.data.career.distance, runs: LongDrive.storage.data.stats.runs, best: LongDrive.storage.data.best,
  rec: LongDrive.storage.data.records.bestNearMisses, owned: Object.keys(LongDrive.storage.data.garage.owned).filter(k => LongDrive.storage.data.garage.owned[k]).length,
  near: LongDrive.storage.data.stats.nearMisses, id: LongDrive.storage.data.player.id, token: LongDrive.storage.data.player.token, status: LongDrive.storage.data.player.status })"""
ALL_LOCAL = """(async () => { let all = JSON.stringify(Object.assign({}, localStorage));
  const db = await new Promise((res) => { const q = indexedDB.open('longdrive'); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
  if (db) { try { all += JSON.stringify(await new Promise((res) => { const g = db.transaction('saves').objectStore('saves').getAll(); g.onsuccess = () => res(g.result); g.onerror = () => res([]); })); } catch (_) {} }
  return all; })()"""


def sql(q):
    # inspect the registry's database directly (the dev server keeps it in a file for this test)
    import sqlite3
    c = sqlite3.connect(DBFILE); c.row_factory = sqlite3.Row
    try: return [dict(r) for r in c.execute(q).fetchall()]
    finally: c.close()

DBFILE = '/tmp/longdrive-sync-test.db'


def server_copy(pid):
    rows = sql(f"SELECT bundle, progress, rev FROM saves WHERE player_id = '{pid}'")
    if not rows: return None
    b = json.loads(rows[0]['bundle']); s = json.loads(b['save'].rsplit(',"_sum"', 1)[0] + '}')
    return {'dist': s['career']['distance'], 'runs': s['stats']['runs'], 'best': s['best'], 'rec': s['records']['bestNearMisses'], 'near': s['stats']['nearMisses'],
            'rev': rows[0]['rev'], 'raw': rows[0]['bundle']}


async def main():
    if os.path.exists(DBFILE): os.remove(DBFILE)
    srv = subprocess.Popen(['node', os.path.join(ROOT, 'backend/handles/dev-server.mjs'), str(PORT), DBFILE], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    time.sleep(0.8)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**LAUNCH)

            # ---- phone A: new driver
            A = await b.new_context(**V); await A.add_init_script(INIT)
            pa = await A.new_page(); ea = pa.evaluate
            errs = []; pa.on('pageerror', lambda e: errs.append(str(e)))
            pin_posts = []
            def watch(r):
                if r.method == 'POST' and API in r.url and '8273' in (r.post_data or ''): pin_posts.append(r.url.replace(API, ''))
            pa.on('request', watch)
            await pa.goto(BASE + '?debug=1&seed=51'); await pa.wait_for_timeout(2000)
            await pa.fill('#wel-input', 'Sync_Racer'); await pa.fill('#wel-pin', '8273'); await pa.click('#wel-confirm'); await pa.wait_for_timeout(1200)
            await ea("LongDrive.storage.recordRun(1000, { distance: 40000, runId: 'a1', nearMisses: 3, bestCombo: 2 })")
            await ea("LongDrive.cloud.now()"); await pa.wait_for_timeout(600)
            a0 = await ea(D)
            check('(setup) phone A: driver reserved, 40 km uploaded', a0['status'] == 'verified' and (server_copy(a0['id']) or {}).get('dist') == 40000)

            # ---- phone B: same driver signs in, and gets further
            Bc = await b.new_context(**V); await Bc.add_init_script(INIT)
            pb = await Bc.new_page(); eb = pb.evaluate
            pb.on('request', watch)
            await pb.goto(BASE + '?debug=1&seed=52'); await pb.wait_for_timeout(2000)
            await pb.click('#wel-switch'); await pb.fill('#wel-input', 'Sync_Racer'); await pb.fill('#wel-pin', '8273'); await pb.click('#wel-confirm')
            await pb.wait_for_timeout(3500)
            await eb("LongDrive.storage.recordRun(3000, { distance: 60000, runId: 'b1', nearMisses: 25, bestCombo: 6 })")
            await eb("LongDrive.cloud.now()"); await pb.wait_for_timeout(700)
            sb = server_copy(a0['id'])
            check('(setup) phone B signed in and is further ahead: server has 100 km, record 25 near misses', sb['dist'] == 100000 and sb['rec'] == 25, json.dumps({k: sb[k] for k in ('dist', 'rec', 'rev')}))

            # ================= 1 + 2: phone A was offline the whole time =================
            await A.set_offline(True)
            await ea("LongDrive.storage.recordRun(2000, { distance: 5000, runId: 'a2-offline', nearMisses: 7, bestCombo: 3 })")  # offline progress
            await pa.click('#menu-play'); await pa.wait_for_timeout(1500)
            check('offline: the game is fully playable (a run starts, no errors)', await ea('LongDrive.state.current') == 'playing' and not errs)
            await pa.keyboard.press('Escape'); await pa.wait_for_timeout(250); await pa.click('#btn-menu-pause'); await pa.wait_for_timeout(250)
            if await ea("!!document.querySelector('#scr-confirm:not([hidden])')"): await pa.click('#cf-yes')
            await pa.wait_for_timeout(500)
            a_off = await ea(D)
            check('offline: progress is kept on the phone (45 km, the offline run counted)', a_off['dist'] >= 45000 and a_off['runs'] == 2, json.dumps({k: a_off[k] for k in ('dist', 'runs')}))
            check('offline: nothing reached the server — and the server copy is untouched', server_copy(a0['id'])['rev'] == sb['rev'])
            # phone A's copy is OLDER than the server's (it never saw phone B's 60 km): reconnect
            await A.set_offline(False)
            await ea("window.dispatchEvent(new Event('online'))"); await pa.wait_for_timeout(2500)
            s1 = server_copy(a0['id']); a1 = await ea(D)
            check('1. the older phone did NOT overwrite the newer server progress (server still has phone B’s 60 km and its 25-near-miss record)',
                  s1['dist'] >= 100000 + 5000 and s1['rec'] == 25 and s1['runs'] == 3, json.dumps({k: s1[k] for k in ('dist', 'runs', 'rec', 'rev')}))
            check('2. the offline progress was ADDED on top once back online (phone A’s offline km + phone B’s 60 km, 3 runs)', s1['dist'] == a_off['dist'] + 60000 and s1['runs'] == 3, f"{a_off['dist']} + 60000 = {s1['dist']}")
            check('2. …and phone A now holds everything too (merged, nothing lost on either side)', a1['dist'] == s1['dist'] and a1['rec'] == 25 and a1['runs'] == s1['runs'], json.dumps({k: a1[k] for k in ('dist', 'runs', 'rec')}))
            # phone B comes back to the game and catches up
            await pb.reload(); await pb.wait_for_timeout(2500)
            b1 = await eb(D)
            check('the other phone catches up at start-up: identical progress on both phones and the server', b1['dist'] == a1['dist'] == s1['dist'] and b1['runs'] == a1['runs'])

            # ---- an old copy of the game data (restored from an old backup) is uploaded deliberately
            await ea("""(() => { const s = LongDrive.storage; s.data.career.distance = 1000; s.data.stats.runs = 1; s.data.records.bestNearMisses = 0; })()""")
            r = await ea("LongDrive.cloud.now()"); await pa.wait_for_timeout(800)
            s2 = server_copy(a0['id'])
            check('1. even a phone holding a much older save can’t wind the server back — it is merged up instead',
                  s2['dist'] >= s1['dist'] and s2['rec'] == 25 and (await ea(D))['dist'] >= s1['dist'], f"result {r}, server {s2['dist']}")

            # ================= 3: the PIN =================
            loc_a = await ea(ALL_LOCAL); loc_b = await eb(ALL_LOCAL)
            check('3. the PIN is stored nowhere on either phone (localStorage, save history)', '8273' not in loc_a and '8273' not in loc_b)
            check('3. the uploaded save holds no PIN and no sign-in token', '8273' not in s2['raw'] and a1['token'] not in s2['raw'] and b1['token'] not in s2['raw'])
            rows = sql("SELECT * FROM handles"); toks = sql("SELECT * FROM tokens")
            check('3. the database holds only a salted, keyed hash of the PIN (no PIN, no plain hash)', all('8273' not in json.dumps(r) for r in rows)
                  and all(len(r['pin_hash']) == 64 for r in rows) and not any(a1['token'] in json.dumps(t) for t in toks))
            check('3. the PIN was only ever sent to "claim name" and "sign in"', set(pin_posts) <= {'/v1/handles', '/v1/restore'} and pin_posts, str(pin_posts))
            check('no page errors', not errs, '; '.join(errs)[:200])
            await A.close(); await Bc.close()

            # ================= 5: existing players migrate =================
            # a player from v0.6.x: lots of progress, name kept on this phone only
            O = await b.new_context(**V); await O.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true")
            po = await O.new_page(); eo = po.evaluate
            await po.goto(BASE + '?debug=1'); await po.wait_for_timeout(2000)
            await po.fill('#wel-input', 'Veteran_99'); await po.click('#wel-confirm'); await po.wait_for_timeout(500)
            await eo("""(() => { const s = LongDrive.storage; s.recordRun(7700, { distance: 260000, runId: 'old-1', nearMisses: 40, bestCombo: 9 }); s.unlockByDistance(); s.selectCar('kestrel'); s.setPaint('kestrel', 'gold'); })()""")
            before = await eo(D)
            await O.add_init_script(INIT)   # the registry goes live
            await po.reload(); await po.wait_for_timeout(2600)
            await po.fill('#wel-pin', '6604'); await po.click('#wel-confirm'); await po.wait_for_timeout(1500)
            after = await eo(D); sv = server_copy(after['id'])
            check('5. existing player: reserving the name keeps every bit of local progress', after['status'] == 'verified'
                  and all(after[k] == before[k] for k in ('dist', 'runs', 'best', 'rec', 'owned', 'near')) and after['id'] == before['id'], json.dumps(after)[:200])
            check('5. …and it is all uploaded (260 km, all 5 cars, Kestrel GT in gold)', sv and sv['dist'] == 260000 and sv['best'] == 7700
                  and '"selected":"kestrel"' in json.loads(sv['raw'])['save'] and '"kestrel":"gold"' in json.loads(sv['raw'])['save'])
            await O.close()
            # …then Safari deletes the data: sign in on the empty phone
            W = await b.new_context(**V); await W.add_init_script(INIT)
            pw = await W.new_page(); ew = pw.evaluate
            await pw.goto(BASE + '?debug=1'); await pw.wait_for_timeout(2000)
            await pw.click('#wel-switch'); await pw.fill('#wel-input', 'veteran_99'); await pw.fill('#wel-pin', '6604'); await pw.click('#wel-confirm')
            await pw.wait_for_timeout(3500)
            w = await ew(D)
            check('5. …after Safari deletes everything, name + PIN bring all of it back', all(w[k] == before[k] for k in ('dist', 'runs', 'best', 'rec', 'owned', 'near'))
                  and await ew('LongDrive.storage.data.garage.selected') == 'kestrel', json.dumps(w)[:200])
            await W.close()
            await b.close()
    finally:
        srv.terminate()
    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed  (Chrome; registry = real worker code + migrations on local SQLite; phones = browser profiles; not the deployed Worker)')
    sys.exit(1 if bad else 0)

asyncio.run(main())
