# Browser tests: progress kept online with a reserved name + PIN, and brought
# back after the phone loses the website's data (what iPhone Safari does
# after ~7 days away). Uses the REAL worker code + schema on local SQLite
# (backend/handles/dev-server.mjs) — not the deployed Cloudflare service.
# "Safari deleted the data" is simulated with a brand-new browser profile.
import asyncio, json, os, subprocess, sys, time, urllib.request
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import OUT, LAUNCH, BASE

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

PORT = 8788
API = f'http://localhost:{PORT}'
INIT = f"window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_HANDLE_API__ = '{API}'"
V = dict(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
SNAP = """({ handle: LongDrive.storage.data.player.handle, status: LongDrive.storage.data.player.status, id: LongDrive.storage.data.player.id,
  token: LongDrive.storage.data.player.token, best: LongDrive.storage.data.best, dist: LongDrive.storage.data.career.distance,
  runs: LongDrive.storage.data.stats.runs, owned: Object.keys(LongDrive.storage.data.garage.owned).filter(k => LongDrive.storage.data.garage.owned[k]).sort(),
  car: LongDrive.storage.data.garage.selected, paint: LongDrive.storage.data.garage.paint.furia, haptics: LongDrive.storage.data.settings.haptics,
  records: JSON.stringify(LongDrive.storage.data.records) })"""
CRASH = """(() => { const g = LongDrive.game; g.trafficEnabled = false; g.traffic.cars.length = 0; const l = g.player.lane; const r = g.assets.vehicles.sedan.body;
  g.traffic.cars.push({ id: Math.random(), type: 'sedan', color: 'red', lane: l, lat: (l - 1) * 3.6, len: r.l, w: r.w, z: g.dist + 12, prevZ: g.dist + 12, v: 1, threat: false, close: false, passed: false }); })()"""


def http(method, path, body=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body is not None else None, headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')


async def wait_state(ev, name, ms=5000):
    for _ in range(ms // 50):
        if await ev('LongDrive.state.current') == name: return True
        await asyncio.sleep(0.05)
    return False

async def welcome_on(ev):
    return await ev("document.getElementById('scr-welcome').classList.contains('on')")


async def main():
    srv = subprocess.Popen(['node', os.path.join(ROOT, 'backend/handles/dev-server.mjs'), str(PORT)], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    time.sleep(0.8)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**LAUNCH)

            # ================= phone 1: claim a name with a PIN, make progress =================
            ph1 = await b.new_context(**V); await ph1.add_init_script(INIT)
            page = await ph1.new_page(); ev = page.evaluate
            errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
            saves = []; page.on('request', lambda r: r.method == 'POST' and r.url.endswith('/v1/save') and saves.append(time.time()))
            await page.goto(BASE + '?debug=1&seed=41'); await page.wait_for_timeout(2200)
            check('first launch with online names: name + PIN fields, and "I’ve played before"', await welcome_on(ev)
                  and await ev("document.getElementById('wel-pin').offsetParent !== null && document.getElementById('wel-switch').offsetParent !== null"))
            await page.fill('#wel-input', 'Kestrel_King'); await page.fill('#wel-pin', '4827'); await page.click('#wel-confirm'); await page.wait_for_timeout(1500)
            me1 = await ev(SNAP)
            check('name reserved online with the PIN (verified, signed in)', me1['status'] == 'verified' and len(me1['token']) >= 40 and not await welcome_on(ev), json.dumps(me1)[:120])
            # play a real run, then simulate a long career (many runs) so cars unlock
            await page.click('#menu-play'); await wait_state(ev, 'playing'); await page.wait_for_timeout(3000)
            n_before = len(saves)
            await ev(CRASH); await wait_state(ev, 'gameOver', 6000); await page.wait_for_timeout(1500)
            check('game over: progress uploaded straight away', len(saves) > n_before, f'{len(saves) - n_before} uploads')
            await ev("LongDrive.storage.recordRun(4200, { distance: 125000, runId: 'sim-career', nearMisses: 9, bestCombo: 5 }); LongDrive.storage.unlockByDistance(); LongDrive.storage.selectCar('furia'); LongDrive.storage.setPaint('furia', 'midnight'); LongDrive.storage.setSetting('haptics', false)")
            await page.click('#btn-menu-over'); await wait_state(ev, 'ready')
            await ev("LongDrive.cloud.now()"); await page.wait_for_timeout(800)
            me1 = await ev(SNAP)
            st, srvcopy = http('POST', '/v1/load', {'playerId': me1['id'], 'token': me1['token']})
            check('the server holds the progress (distance, cars, best) — and not the sign-in token',
                  st == 200 and srvcopy['bundle'] and '125' in srvcopy['bundle'] and me1['token'] not in srvcopy['bundle'], str(st))
            check('no page errors (phone 1)', not errs, '; '.join(errs)[:200])

            # ================= someone else wants the same name =================
            other = await b.new_context(**V); await other.add_init_script(INIT)
            op = await other.new_page(); oev = op.evaluate
            await op.goto(BASE + '?debug=1'); await op.wait_for_timeout(2200)
            await op.fill('#wel-input', 'kestrel.king'); await op.wait_for_timeout(900)
            m = await oev("document.getElementById('wel-msg').textContent")
            await op.fill('#wel-pin', '7391'); await op.click('#wel-confirm'); await op.wait_for_timeout(900)
            check('another player can’t take the name (any spelling): "Taken", still on the name screen',
                  'Taken' in m and await welcome_on(oev) and not await oev('LongDrive.storage.data.player.handle'), m)
            await other.close()

            # ================= phone 1 "after 7 days": Safari deleted everything =================
            wiped = await b.new_context(**V); await wiped.add_init_script(INIT)
            page2 = await wiped.new_page(); ev2 = page2.evaluate
            errs2 = []; page2.on('pageerror', lambda e: errs2.append(str(e)))
            await page2.goto(BASE + '?debug=1&seed=42'); await page2.wait_for_timeout(2200)
            check('data deleted: the game starts fresh and asks for a name', await welcome_on(ev2) and (await ev2(SNAP))['dist'] == 0)
            await page2.click('#wel-switch'); await page2.wait_for_timeout(200)
            check('"I’ve played before" → sign-in screen (name + PIN)', 'SIGN IN' in await ev2("document.getElementById('wel-title').textContent")
                  and await ev2("document.getElementById('wel-confirm').textContent") == 'Sign in')
            await page2.fill('#wel-input', 'Kestrel_King'); await page2.fill('#wel-pin', '1111'); await page2.click('#wel-confirm'); await page2.wait_for_timeout(800)
            m = await ev2("document.getElementById('wel-msg').textContent")
            check('wrong PIN: refused, tries left shown, nothing restored', 'Wrong PIN' in m and '4 tries left' in m and (await ev2(SNAP))['dist'] == 0, m)
            await page2.fill('#wel-pin', '4827'); await page2.click('#wel-confirm')
            await page2.wait_for_timeout(3500)  # signs in, uploads, reloads
            me2 = await ev2(SNAP)
            check('right PIN: everything is back — name, distance, runs, best, cars, chosen car + paint, records, settings',
                  me2['handle'] == 'Kestrel_King' and me2['status'] == 'verified' and me2['dist'] == me1['dist'] and me2['runs'] == me1['runs']
                  and me2['best'] == me1['best'] and me2['owned'] == me1['owned'] and me2['car'] == 'furia' and me2['paint'] == 'midnight'
                  and me2['records'] == me1['records'] and me2['haptics'] is False, json.dumps({k: (me1[k], me2[k]) for k in me1 if me1[k] != me2[k] and k != 'token'})[:300])
            check('…same player online, this phone has its own sign-in', me2['id'] == me1['id'] and me2['token'] and me2['token'] != me1['token'])
            check('…straight to the menu (no name screen), car shown in the menu', not await welcome_on(ev2) and await ev2('LongDrive.state.current') == 'ready')
            await page2.screenshot(path=os.path.join(OUT, 'cloud-restored.png'))

            # ================= more progress on the new phone; the old phone catches up =================
            await page2.click('#menu-play'); await wait_state(ev2, 'playing'); await page2.wait_for_timeout(2500)
            await ev2(CRASH); await wait_state(ev2, 'gameOver', 6000); await page2.wait_for_timeout(1500)
            d2 = await ev2('LongDrive.storage.data.career.distance')
            await page.reload(); await page.wait_for_timeout(3000)
            d1 = await ev('LongDrive.storage.data.career.distance')
            check('the other signed-in phone picks up the new progress at start-up (merged, nothing lost)', d1 == d2 and d1 > me1['dist'], f'{me1["dist"]} → {d1} (new phone {d2})')
            check('no page errors (restored phone)', not errs2, '; '.join(errs2)[:200])

            # ================= change PIN from Settings =================
            await page.click('#menu-settings'); await page.wait_for_timeout(200)
            check('Settings offers Change PIN (not Reserve / Sign in) when signed in',
                  await ev("!document.getElementById('pl-pin').hidden && document.getElementById('pl-reserve').hidden && document.getElementById('pl-signin').hidden"))
            await page.click('#pl-pin'); await page.wait_for_timeout(200)
            check('…PIN-only screen', await ev("document.getElementById('wel-input').offsetParent === null && document.getElementById('wel-pin').offsetParent !== null"))
            await page.fill('#wel-pin', '6150'); await page.click('#wel-confirm'); await page.wait_for_timeout(900)
            check('…new PIN works for signing in, old one doesn’t', http('POST', '/v1/restore', {'handle': 'Kestrel_King', 'pin': '4827'})[0] == 403
                  and http('POST', '/v1/restore', {'handle': 'Kestrel_King', 'pin': '6150'})[0] == 200)
            await wiped.close()

            # ================= too many wrong PINs =================
            ctx = await b.new_context(**V); await ctx.add_init_script(INIT)
            pg = await ctx.new_page(); pev = pg.evaluate
            await pg.goto(BASE + '?debug=1'); await pg.wait_for_timeout(2200)
            await pg.wait_for_selector('#scr-welcome.on #wel-switch')
            await pg.click('#wel-switch'); await pg.wait_for_selector('#scr-welcome.restore'); await pg.fill('#wel-input', 'Kestrel_King')
            for pin in ('2001', '2002', '2003', '2004', '2005'):
                await pg.fill('#wel-pin', pin); await pg.click('#wel-confirm'); await pg.wait_for_timeout(500)
            m = await pev("document.getElementById('wel-msg').textContent")
            check('5 wrong PINs: the name is locked for a while (says when), nothing restored', 'Too many wrong PINs' in m and 'min' in m and await welcome_on(pev), m)
            await ctx.close()
            await ph1.close()

            # ================= a name chosen before online names existed =================
            old = await b.new_context(**V)
            await old.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true")
            op = await old.new_page(); oev = op.evaluate
            await op.goto(BASE + '?debug=1'); await op.wait_for_timeout(2200)
            await op.fill('#wel-input', 'Early_Bird'); await op.click('#wel-confirm'); await op.wait_for_timeout(500)
            await oev("LongDrive.storage.recordRun(900, { distance: 30000, runId: 'early-1', nearMisses: 2, bestCombo: 2 })")
            check('(setup) a player from before: name kept on this device only', (await oev(SNAP))['status'] == 'local')
            await old.add_init_script(INIT)  # the registry goes live
            await op.reload(); await op.wait_for_timeout(2600)
            check('registry live: they are asked once to reserve their name, name filled in', await welcome_on(oev)
                  and 'RESERVE' in await oev("document.getElementById('wel-title').textContent") and await oev("document.getElementById('wel-input').value") == 'Early_Bird')
            await op.fill('#wel-pin', '3920'); await op.click('#wel-confirm'); await op.wait_for_timeout(1500)
            o = await oev(SNAP)
            st, c = http('POST', '/v1/load', {'playerId': o['id'], 'token': o['token']})
            check('…reserved with their progress, and the progress is uploaded', o['status'] == 'verified' and o['dist'] == 30000 and st == 200 and c['bundle'] and '30000' in c['bundle'])
            await old.close()
            # "Later" is respected for the day
            later = await b.new_context(**V); await later.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true")
            lp = await later.new_page(); lev = lp.evaluate
            await lp.goto(BASE + '?debug=1'); await lp.wait_for_timeout(2200)
            await lp.fill('#wel-input', 'Late_Comer'); await lp.click('#wel-confirm'); await lp.wait_for_timeout(400)
            await later.add_init_script(INIT); await lp.reload(); await lp.wait_for_timeout(2600)
            await lp.click('#wel-cancel'); await lp.wait_for_timeout(300)
            await lp.reload(); await lp.wait_for_timeout(2600)
            check('"Later": not asked again the same day; Settings still offers "Reserve name with a PIN"', not await welcome_on(lev)
                  and await lev("(document.getElementById('menu-settings').click(), !document.getElementById('pl-reserve').hidden)"))
            await later.close()

            # ================= registry unreachable: honest, game unaffected =================
            ctx = await b.new_context(**V); await ctx.add_init_script(INIT)
            pg = await ctx.new_page(); pev = pg.evaluate
            await pg.route(API + '/**', lambda r: r.abort('connectionrefused'))
            await pg.goto(BASE + '?debug=1'); await pg.wait_for_timeout(2200)
            await pg.click('#wel-switch'); await pg.fill('#wel-input', 'Kestrel_King'); await pg.fill('#wel-pin', '6150'); await pg.click('#wel-confirm'); await pg.wait_for_timeout(1200)
            m = await pev("document.getElementById('wel-msg').textContent")
            check('signing in with no connection: says so, nothing changed', 'Couldn’t reach' in m and await welcome_on(pev) and (await pev(SNAP))['dist'] == 0, m)
            await ctx.close()

            await b.close()
    finally:
        srv.terminate()
    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed  (Chrome; registry = real worker code on local SQLite, not the deployed service; "Safari deleted the data" simulated with a new browser profile)')
    sys.exit(1 if bad else 0)

asyncio.run(main())
