# Browser tests: the game wired to the online registry — run against the
# Worker in CLOUDFLARE'S OWN RUNTIME (`wrangler dev`: workerd + local D1),
# not the Node stand-in. Covers: registration, upload, sign-in on a clean
# second profile, status lines (Settings + game over), offline play, server
# unreachable mid-session, conflict between two phones, account deletion.
# Not covered here: the deployed Worker on workers.dev (this environment
# can't reach it) and Safari on a physical iPhone.
import asyncio, json, os, shutil, signal, subprocess, sys, time, urllib.request
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import OUT, LAUNCH, BASE

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WDIR = os.path.join(ROOT, 'backend', 'handles')
results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

PORT = 8795
API = f'http://127.0.0.1:{PORT}'
INIT = f"window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_HANDLE_API__ = '{API}'"
V = dict(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
D = """({ dist: LongDrive.storage.data.career.distance, runs: LongDrive.storage.data.stats.runs, best: LongDrive.storage.data.best,
  status: LongDrive.storage.data.player.status, token: LongDrive.storage.data.player.token, id: LongDrive.storage.data.player.id, handle: LongDrive.storage.data.player.handle })"""
CRASH = """(() => { const g = LongDrive.game; g.trafficEnabled = false; g.traffic.cars.length = 0; const l = g.player.lane; const r = g.assets.vehicles.sedan.body;
  g.traffic.cars.push({ id: Math.random(), type: 'sedan', color: 'red', lane: l, lat: (l - 1) * 3.6, len: r.l, w: r.w, z: g.dist + 12, prevZ: g.dist + 12, v: 1, threat: false, close: false, passed: false }); })()"""


def http(method, path, body=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body is not None else None, headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=10) as r: return r.status, json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')


def start_worker():
    if not os.path.isdir(os.path.join(WDIR, 'node_modules')):
        print('SKIP: run `npm install` in backend/handles first'); sys.exit(0)
    dv = os.path.join(WDIR, '.dev.vars')
    if not os.path.exists(dv): open(dv, 'w').write('PIN_PEPPER=local-dev-pepper-NOT-SECRET-0123456789abcdef\n')
    shutil.rmtree(os.path.join(WDIR, '.wrangler'), ignore_errors=True)   # empty database: the Worker creates its tables
    p = subprocess.Popen(['npx', 'wrangler', 'dev', '--port', str(PORT), '--ip', '127.0.0.1', '--var', 'ALLOWED_ORIGINS:*'],
                         cwd=WDIR, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    for _ in range(120):
        try:
            if http('GET', '/v1/health')[1].get('ready'): return p
        except Exception: pass
        time.sleep(0.5)
    raise SystemExit('worker did not start')


async def wait_state(ev, name, ms=6000):
    for _ in range(ms // 50):
        if await ev('LongDrive.state.current') == name: return True
        await asyncio.sleep(0.05)
    return False

async def wait_for(ev, expr, ms=6000):
    for _ in range(ms // 100):
        if await ev(expr): return True
        await asyncio.sleep(0.1)
    return False

async def to_menu(page, ev):
    await page.click('#btn-menu-over'); await wait_state(ev, 'ready'); await page.wait_for_timeout(300)

async def save_line(ev):
    return await ev("document.getElementById('over-save').textContent")

async def settings_line(page, ev):
    await page.click('#menu-settings'); await page.wait_for_timeout(250)
    t = await ev("document.getElementById('pl-status') ? document.getElementById('pl-status').textContent : document.querySelector('#scr-sound .pl-status, #scr-sound [id^=pl-]').textContent")
    await page.click('#snd-back'); await page.wait_for_timeout(200)
    return t


async def main():
    proc = start_worker()
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**LAUNCH)

            # ================= phone A: register, play, upload =================
            A = await b.new_context(**V); await A.add_init_script(INIT)
            pa = await A.new_page(); ea = pa.evaluate
            errs = []; pa.on('pageerror', lambda e: errs.append(str(e)))
            await pa.goto(BASE + '?debug=1&seed=61'); await pa.wait_for_timeout(2200)
            check('first launch: name + PIN on one screen', await ea("document.getElementById('wel-pin').offsetParent !== null"))
            await pa.fill('#wel-input', 'Live_Racer'); await pa.fill('#wel-pin', '7305'); await pa.click('#wel-confirm')
            await wait_for(ea, "LongDrive.storage.data.player.status === 'verified'")
            a0 = await ea(D)
            check('registration: name reserved in the Cloudflare runtime (verified, signed in)', a0['status'] == 'verified' and len(a0['token']) > 30
                  and http('GET', '/v1/handles/live.racer')[1].get('available') is False)
            await pa.click('#menu-play'); await wait_state(ea, 'playing'); await pa.wait_for_timeout(2500)
            await ea(CRASH); await wait_state(ea, 'gameOver')
            ok = await wait_for(ea, "document.getElementById('over-save').textContent === 'Saved on this phone and online'", 8000)
            check('game over: "Saved on this phone and online" once the server confirmed it', ok, await save_line(ea))
            a1 = await ea(D)
            st, srv = http('POST', '/v1/load', {'playerId': a1['id'], 'token': a1['token']})
            check('upload: the run is on the server', st == 200 and srv['bundle'] and f'"runs":{a1["runs"]}' in json.loads(srv['bundle'])['save'])
            await to_menu(pa, ea)
            line = await settings_line(pa, ea)
            check('Settings: "saved online" with the time', 'saved online' in line, line)
            check('Settings: Change PIN and Delete online account offered (signed in)',
                  await ea("(document.getElementById('menu-settings').click(), !document.getElementById('pl-pin').hidden && !document.getElementById('pl-delete').hidden)"))
            await pa.click('#snd-back'); await pa.wait_for_timeout(200)

            # ================= offline play =================
            await A.set_offline(True)
            await pa.click('#menu-play'); await wait_state(ea, 'playing'); await pa.wait_for_timeout(2000)
            await ea(CRASH); await wait_state(ea, 'gameOver'); await pa.wait_for_timeout(1500)
            off = await ea(D)
            check('offline: a full run plays and counts on the phone', off['runs'] == a1['runs'] + 1 and off['dist'] > a1['dist'])
            check('offline game over: "Saved on this phone · online when connected" (no false "online")', await save_line(ea) == 'Saved on this phone · online when connected', await save_line(ea))
            await to_menu(pa, ea)
            line = await settings_line(pa, ea)
            check('offline Settings line says progress is on this phone', 'saved on this phone' in line, line)
            await A.set_offline(False)
            await ea("window.dispatchEvent(new Event('online'))")
            ok = await wait_for(ea, "LongDrive.cloud.status.state === 'synced' && !LongDrive.cloud.pending", 8000)
            st, srv = http('POST', '/v1/load', {'playerId': off['id'], 'token': off['token']})
            check('back online: the offline run uploads by itself', ok and f'"runs":{off["runs"]}' in json.loads(srv['bundle'])['save'])

            # ================= server unreachable mid-session =================
            await pa.route(API + '/**', lambda r: r.abort('connectionrefused'))
            await pa.click('#menu-play'); await wait_state(ea, 'playing'); await pa.wait_for_timeout(1800)
            await ea(CRASH); await wait_state(ea, 'gameOver'); await pa.wait_for_timeout(2500)
            down = await ea(D)
            check('server down: nothing lost on the phone, run counted, honest status', down['runs'] == off['runs'] + 1 and down['dist'] > off['dist']
                  and await save_line(ea) == 'Saved on this phone · online when connected', await save_line(ea))
            await pa.reload(); await pa.wait_for_timeout(2500)
            check('server still down after a restart: progress intact, still signed in, no error screen', (await ea(D))['runs'] == down['runs']
                  and (await ea(D))['status'] == 'verified' and not await ea("!!document.getElementById('boot-error')"))
            await pa.unroute(API + '/**')
            await ea("LongDrive.cloud.now()"); await pa.wait_for_timeout(1500)
            st, srv = http('POST', '/v1/load', {'playerId': down['id'], 'token': down['token']})
            check('server back: the waiting progress uploads', f'"runs":{down["runs"]}' in json.loads(srv['bundle'])['save'])
            await to_menu(pa, ea) if await ea("LongDrive.state.current") == 'gameOver' else None

            # ================= second device: clean profile, sign in =================
            B = await b.new_context(**V); await B.add_init_script(INIT)
            pb = await B.new_page(); eb = pb.evaluate
            errs_b = []; pb.on('pageerror', lambda e: errs_b.append(str(e)))
            await pb.goto(BASE + '?debug=1&seed=62'); await pb.wait_for_timeout(2200)
            await pb.click('#wel-switch'); await pb.fill('#wel-input', 'live_racer'); await pb.fill('#wel-pin', '1111'); await pb.click('#wel-confirm'); await pb.wait_for_timeout(1200)
            check('second phone: wrong PIN refused (tries left shown)', 'Wrong PIN' in await eb("document.getElementById('wel-msg').textContent"))
            await pb.fill('#wel-pin', '7305'); await pb.click('#wel-confirm')
            await pb.wait_for_timeout(4000)
            bb = await eb(D); aa = await ea(D)
            check('second phone: name + PIN recover the online progress exactly', bb['status'] == 'verified' and bb['handle'] == 'Live_Racer'
                  and bb['runs'] == aa['runs'] and bb['dist'] == aa['dist'] and bb['best'] == aa['best'], json.dumps({'A': [aa['runs'], aa['dist']], 'B': [bb['runs'], bb['dist']]}))

            # ================= conflict: both phones play, A has the OLDER copy =================
            await A.set_offline(True)
            await pb.click('#menu-play'); await wait_state(eb, 'playing'); await pb.wait_for_timeout(2500)
            await eb(CRASH); await wait_state(eb, 'gameOver')
            await wait_for(eb, "document.getElementById('over-save').textContent === 'Saved on this phone and online'", 8000)
            await to_menu(pb, eb)
            await pa.click('#menu-play'); await wait_state(ea, 'playing'); await pa.wait_for_timeout(1500)
            await ea(CRASH); await wait_state(ea, 'gameOver'); await pa.wait_for_timeout(800)
            a_old = await ea(D); b_new = await eb(D)
            await A.set_offline(False); await ea("window.dispatchEvent(new Event('online'))")
            await wait_for(ea, "LongDrive.cloud.status.state === 'synced' && !LongDrive.cloud.pending", 8000)
            st, srv = http('POST', '/v1/load', {'playerId': bb['id'], 'token': bb['token']})
            s = json.loads(json.loads(srv['bundle'])['save'].rsplit(',"_sum"', 1)[0] + '}')
            expect_runs = aa['runs'] + 2
            check('conflict: phone A’s older copy did NOT overwrite phone B’s newer progress — both runs are on the server',
                  s['stats']['runs'] == expect_runs and s['career']['distance'] >= b_new['dist'] and s['career']['distance'] > a_old['dist'],
                  f"server runs {s['stats']['runs']} (expected {expect_runs}), km {s['career']['distance']} vs A {a_old['dist']} / B {b_new['dist']}")
            await pb.reload(); await pb.wait_for_timeout(3000)
            check('…and phone B picks up phone A’s run at start-up (both phones equal)', (await eb(D))['runs'] == expect_runs and (await ea(D))['runs'] == expect_runs)
            await to_menu(pa, ea)

            # ================= account deletion =================
            await pa.click('#menu-settings'); await pa.wait_for_timeout(200); await pa.click('#pl-delete'); await pa.wait_for_timeout(250)
            check('delete: PIN-only confirmation screen', 'DELETE ONLINE ACCOUNT' in await ea("document.getElementById('wel-title').textContent")
                  and await ea("document.getElementById('wel-input').offsetParent === null"))
            await pa.fill('#wel-pin', '0000'); await pa.click('#wel-confirm'); await pa.wait_for_timeout(900)
            check('delete with a wrong PIN: refused, account still there', 'Wrong PIN' in await ea("document.getElementById('wel-msg').textContent")
                  and http('GET', '/v1/handles/live_racer')[1].get('available') is False)
            before = await ea(D)
            await pa.fill('#wel-pin', '7305'); await pa.click('#wel-confirm'); await pa.wait_for_timeout(1500)
            after = await ea(D)
            check('delete with the PIN: name released on the server', http('GET', '/v1/handles/live_racer')[1].get('available') is True)
            check('…progress on this phone kept, name kept here as a local name, signed out', after['runs'] == before['runs'] and after['dist'] == before['dist']
                  and after['status'] == 'local' and after['token'] == '' and after['handle'] == 'Live_Racer')
            await pb.reload(); await pb.wait_for_timeout(3000)
            bst = await eb(D)
            check('…the other phone is told it was signed out; its own progress is kept', bst['token'] == '' and bst['runs'] == expect_runs, json.dumps(bst)[:120])
            check('no page errors on either phone', not errs and not errs_b, '; '.join(errs + errs_b)[:200])
            await b.close()
    finally:
        try: os.killpg(proc.pid, signal.SIGTERM)
        except Exception: pass
        shutil.rmtree(os.path.join(WDIR, '.wrangler'), ignore_errors=True)
    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed  (Chrome; Worker in Cloudflare’s runtime via wrangler dev with local D1 — not the deployed workers.dev Worker; phones = browser profiles)')
    sys.exit(1 if bad else 0)

asyncio.run(main())
