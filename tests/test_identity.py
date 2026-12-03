# Browser tests: player names (v0.5.1). Runs the game in Chrome against
#   (a) no online registry configured — the shipped state today, and
#   (b) the REAL registry code (backend/handles) on a local SQLite database,
#       started here with node — not the deployed Cloudflare service.
# Controller input is SIMULATED (fake gamepad), not a physical pad.
import asyncio, json, os, subprocess, sys, time, urllib.request
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import OUT, LAUNCH, BASE, ROOT
# the simulated gamepad from test_gamepad.py (read, not imported: that file runs its tests on import)
_g = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'test_gamepad.py')).read()
_i = _g.index('FAKE = """') + len('FAKE = """')
FAKE = _g[_i:_g.index('"""', _i)]
CROSS = 0

results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

API = 'http://localhost:8787'
NO_SPLASH = "window.__LONGDRIVE_TEST_NO_SPLASH__ = true"
WITH_API = NO_SPLASH + f"; window.__LONGDRIVE_HANDLE_API__ = '{API}'"

def http(method, path, body=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body else None,
                                 headers={'Content-Type': 'application/json', 'Origin': 'http://localhost:8000'})
    try:
        with urllib.request.urlopen(req, timeout=5) as r: return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read())

async def main():
    srv = subprocess.Popen(['node', os.path.join(ROOT, 'backend/handles/dev-server.mjs'), '8787'], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            if http('GET', '/v1/health')[0] == 200: break
        except Exception: time.sleep(0.1)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**LAUNCH)
            V = dict(viewport={'width': 393, 'height': 852}, device_scale_factor=2, is_mobile=True, has_touch=True)

            # ================= A. no registry configured (the shipped state) =================
            ctx = await b.new_context(**V)
            page = await ctx.new_page(); ev = page.evaluate
            errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
            await page.add_init_script(NO_SPLASH)
            await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(2200)
            on = lambda: ev("document.getElementById('scr-welcome').classList.contains('on')")
            check('first launch: the name screen is shown before the menu', await on() and await ev('LongDrive.state.current') == 'ready'
                  and await ev("getComputedStyle(document.getElementById('scr-start')).visibility") == 'hidden')
            await page.screenshot(path=os.path.join(OUT, 'identity-first.png'))
            note = await ev("document.getElementById('wel-note').textContent")
            check('honest note: names are kept on this device; not reserved online yet', 'this device' in note and 'isn’t live yet' in note, note)
            # can't get into the game without a name
            await page.mouse.click(196, 780); await page.keyboard.press('Escape'); await page.wait_for_timeout(300)
            await ev("document.getElementById('menu-play').click()"); await page.wait_for_timeout(300)
            check('no way into a run without a name (taps, keys, hidden menu button)', await ev('LongDrive.state.current') == 'ready' and await on())
            await page.click('#wel-confirm'); await page.wait_for_timeout(200)
            check('empty name refused with a helpful message', await on() and await ev("document.getElementById('wel-msg').textContent") == 'Enter a name to drive under.')
            for bad, want in [('ab', 'At least 3 characters.'), ('Night Rider', 'No spaces'), ('9Lives', 'Start with a letter.'), ('Admin', 'reserved'), ('Racer!', 'Use letters')]:
                await page.fill('#wel-input', bad); await page.wait_for_timeout(150)
                msg = await ev("document.getElementById('wel-msg').textContent")
                check(f'live validation: "{bad}" → {want}', want in msg, msg)
            await page.fill('#wel-input', 'Admin'); await page.click('#wel-confirm'); await page.wait_for_timeout(200)
            check('…and an invalid name can’t be confirmed; retry immediately', await on() and not await ev('LongDrive.storage.data.player.handle'))
            await page.click('#wel-suggest'); await page.wait_for_timeout(150)
            sug = await ev("document.getElementById('wel-input').value")
            check('Suggest fills in a valid name', len(sug) >= 3 and await ev("document.getElementById('wel-msg').textContent") == 'Looks good.', sug)
            k0 = (await ev('LongDrive.input.stats')).get('keys', 0)
            await page.fill('#wel-input', ''); await page.type('#wel-input', 'Night_Rider'); await page.press('#wel-input', 'Enter'); await page.wait_for_timeout(400)
            pl = await ev('LongDrive.storage.data.player')
            check('Enter confirms: name kept on this device (status "local", never "verified")', not await on() and pl['handle'] == 'Night_Rider' and pl['status'] == 'local' and len(pl['id']) >= 16, str(pl))
            check('typing the name never steered, paused or started anything', await ev('LongDrive.state.current') == 'ready' and (await ev('LongDrive.input.stats')).get('keys', 0) == k0)
            check('menu shows the driver', await ev("document.getElementById('driver-line').textContent") == 'DRIVER · Night_Rider')
            raw = json.loads((await ev("localStorage.getItem('longdrive.save')")).rsplit(',"_sum"', 1)[0] + '}')
            check('identity is part of the saved progress', raw['player']['handle'] == 'Night_Rider')
            await page.reload(); await page.wait_for_timeout(2000)
            check('relaunch: not asked again; same identity', not await on() and (await ev('LongDrive.storage.data.player'))['id'] == pl['id'])
            await page.click('#menu-settings'); await page.wait_for_timeout(200)
            check('Settings shows the name and how it is held', await ev("document.getElementById('pl-name').textContent") == 'Night_Rider'
                  and 'Saved on this device' == await ev("document.getElementById('pl-status').textContent"))
            await page.click('#pl-change'); await page.wait_for_timeout(300)
            check('Change name opens the name screen with Cancel', await on() and await ev("document.getElementById('wel-cancel').offsetParent !== null"))
            await page.fill('#wel-input', 'Ghost_9'); await page.click('#wel-confirm'); await page.wait_for_timeout(400)
            pl2 = await ev('LongDrive.storage.data.player')
            check('rename keeps the same player and progress; previous name remembered', pl2['handle'] == 'Ghost_9' and pl2['id'] == pl['id'] and pl2['previous'] == 'Night_Rider'
                  and await ev("document.getElementById('scr-sound').classList.contains('on')"))
            check('no page errors (A)', not errs, '; '.join(errs))
            await ctx.close()

            # ================= B. with the registry =================
            st, _ = http('POST', '/v1/handles', {'handle': 'NightRider', 'playerId': 'someone-else-0000-0000-0001', 'pin': '9035'})
            check('(setup) another driver already holds "NightRider" on the registry', st == 201)
            ctx = await b.new_context(**V)
            page = await ctx.new_page(); ev = page.evaluate
            errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
            posts = []; page.on('request', lambda r: r.method == 'POST' and '/v1/handles' in r.url and posts.append(r.url))
            await page.add_init_script(WITH_API)
            await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(2200)
            on = lambda: ev("document.getElementById('scr-welcome').classList.contains('on')")
            msg = lambda: ev("document.getElementById('wel-msg').textContent")
            note = await ev("document.getElementById('wel-note').textContent")
            check('with the registry: note says the name is yours alone, kept online with a PIN', all(w in note for w in ('no other driver can take it', 'kept online', 'PIN')), note)
            await page.fill('#wel-input', 'nightrider'); await page.wait_for_timeout(900)
            check('availability: lower-case copy of a taken name → "Taken"', 'Taken' in await msg(), await msg())
            await page.fill('#wel-input', 'Night_Rider'); await page.wait_for_timeout(900)
            check('availability: same name with a separator → "Taken"', 'Taken' in await msg(), await msg())
            await page.click('#wel-confirm'); await page.wait_for_timeout(300)
            check('with the registry: a PIN is required to claim a name', 'Choose a 4-digit PIN' in await msg() and await ev("document.getElementById('wel-pin').offsetParent !== null"), await msg())
            await page.fill('#wel-pin', '1234'); await page.click('#wel-confirm'); await page.wait_for_timeout(300)
            check('an easy PIN (1234) is refused before anything is sent', 'Too easy' in await msg(), await msg())
            await page.fill('#wel-pin', '4827'); await page.click('#wel-confirm'); await page.wait_for_timeout(700)
            check('confirming a taken name is refused by the server; player can retry', await on() and 'Taken' in await msg() and not await ev('LongDrive.storage.data.player.handle'))
            await page.fill('#wel-input', 'Midnight7'); await page.wait_for_timeout(900)
            check('availability: free name → "Available"', await msg() == 'Available')
            await page.fill('#wel-pin', '4827')
            n0 = len(posts)
            await ev("document.getElementById('wel-confirm').click(); document.getElementById('wel-confirm').click(); document.getElementById('wel-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))")
            await page.wait_for_timeout(900)
            pl = await ev('LongDrive.storage.data.player')
            check('double/triple submission sends ONE registration', len(posts) - n0 == 1, f'{len(posts) - n0} POSTs')
            check('registered: status "verified" with a rename token kept on the device', pl['status'] == 'verified' and pl['handle'] == 'Midnight7' and len(pl['token']) >= 40 and not await on(), pl['status'])
            check('the server really holds it', http('GET', '/v1/handles/midnight7')[1]['available'] is False)
            check('Settings: "Reserved for you · progress kept online"', 'progress kept online' in await ev("LongDrive.identity.describe()"))
            # rename online
            await page.click('#menu-settings'); await page.click('#pl-change'); await page.wait_for_timeout(300)
            await page.fill('#wel-input', 'NightRider'); await page.click('#wel-confirm'); await page.wait_for_timeout(700)
            check('rename to a taken name refused; old name kept', 'Taken' in await msg() and (await ev('LongDrive.storage.data.player'))['handle'] == 'Midnight7')
            await page.fill('#wel-input', 'Apex_Pilot'); await page.click('#wel-confirm'); await page.wait_for_timeout(700)
            check('rename online: new name reserved, old name released on the server, same player',
                  (await ev('LongDrive.storage.data.player'))['handle'] == 'Apex_Pilot' and http('GET', '/v1/handles/apexpilot')[1]['available'] is False
                  and http('GET', '/v1/handles/midnight7')[1]['available'] is True and (await ev('LongDrive.storage.data.player'))['id'] == pl['id'])
            check('no page errors (B)', not errs, '; '.join(errs))
            await ctx.close()

            # ================= C. network failure / offline =================
            ctx = await b.new_context(**V)
            page = await ctx.new_page(); ev = page.evaluate
            errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
            await page.add_init_script(WITH_API)
            await page.route(API + '/**', lambda r: r.abort('connectionrefused'))
            await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(2200)
            on = lambda: ev("document.getElementById('scr-welcome').classList.contains('on')")
            msg = lambda: ev("document.getElementById('wel-msg').textContent")
            await page.fill('#wel-input', 'Comet_77'); await page.fill('#wel-pin', '5172'); await page.fill('#wel-input', 'Comet_77'); await page.wait_for_timeout(900)
            m = await msg()
            check('registry unreachable: never says "Available"', 'Available' not in m and 'Couldn’t reach' in m, m)
            await page.click('#wel-confirm'); await page.wait_for_timeout(700)
            check('…confirm fails honestly: nothing saved, still on the name screen', await on() and 'Couldn’t reach' in await msg() and not await ev('LongDrive.storage.data.player.handle'))
            check('…offers to continue on this device', await ev("document.getElementById('wel-offline').offsetParent !== null"))
            await page.click('#wel-offline'); await page.wait_for_timeout(400)
            pl = await ev('LongDrive.storage.data.player')
            check('continue on this device: playable now, name marked "reserve it when online"', not await on() and pl['status'] == 'pending' and pl['handle'] == 'Comet_77'
                  and 'reserve it with a PIN when you’re online' in await ev('LongDrive.identity.describe()'))
            stored = await ev("""(async () => { let all = JSON.stringify(Object.assign({}, localStorage));
              const db = await new Promise((res) => { const q = indexedDB.open('longdrive'); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
              if (db) { try { const rows = await new Promise((res) => { const g = db.transaction('saves').objectStore('saves').getAll(); g.onsuccess = () => res(g.result); g.onerror = () => res([]); }); all += JSON.stringify(rows); } catch (_) {} }
              return all; })()""")
            check('the PIN typed while offline is NOT kept anywhere on the phone (localStorage, IndexedDB history)', '5172' not in stored and 'pendingPin' not in stored)
            await page.click('#menu-play'); await page.wait_for_timeout(600)
            check('…and the game itself works without the registry', await ev('LongDrive.state.current') == 'playing')
            await page.keyboard.press('Escape'); await page.wait_for_timeout(200); await page.click('#btn-resume')
            await page.unroute(API + '/**')
            await ev("window.dispatchEvent(new Event('online'))"); await page.wait_for_timeout(900)
            check('connection back mid-run: the run is NOT interrupted', not await on() and await ev('LongDrive.state.current') == 'playing')
            await page.keyboard.press('Escape'); await page.wait_for_timeout(250); await page.click('#btn-menu-pause'); await page.wait_for_timeout(250)
            if await ev("!!document.querySelector('#scr-confirm:not([hidden])')"): await page.click('#cf-yes')
            await page.wait_for_timeout(900)
            check('connection back: asked for a PIN to reserve the name (name filled in)', await on() and 'RESERVE' in await ev("document.getElementById('wel-title').textContent")
                  and await ev("document.getElementById('wel-input').value") == 'Comet_77')
            await page.fill('#wel-pin', '5172'); await page.click('#wel-confirm'); await page.wait_for_timeout(900)
            check('…PIN entered → reserved online → verified', (await ev('LongDrive.storage.data.player'))['status'] == 'verified'
                  and http('GET', '/v1/handles/comet77')[1]['available'] is False)
            await ctx.close()

            # pending name taken by someone else meanwhile
            ctx = await b.new_context(**V)
            page = await ctx.new_page(); ev = page.evaluate
            await page.add_init_script(WITH_API)
            await page.route(API + '/**', lambda r: r.abort('connectionrefused'))
            await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(2200)
            await page.fill('#wel-input', 'Lunar_Fox'); await page.fill('#wel-pin', '5172'); await page.click('#wel-confirm'); await page.wait_for_timeout(600)
            await page.click('#wel-offline'); await page.wait_for_timeout(300)
            http('POST', '/v1/handles', {'handle': 'LunarFox', 'playerId': 'someone-else-0000-0000-0002', 'pin': '9035'})
            await page.unroute(API + '/**')
            await ev("window.dispatchEvent(new Event('online'))"); await page.wait_for_timeout(900)
            check('pending name taken by someone else first: player asked to pick another (progress kept)',
                  await ev("document.getElementById('scr-welcome').classList.contains('on')") and (await ev('LongDrive.storage.data.player'))['status'] == 'pending')
            await page.fill('#wel-input', 'Lunar_Fox2'); await page.fill('#wel-pin', '5172'); await page.click('#wel-confirm'); await page.wait_for_timeout(800)
            check('…new name registered online', (await ev('LongDrive.storage.data.player'))['status'] == 'verified')
            await ctx.close()

            # browser offline
            ctx = await b.new_context(**V)
            page = await ctx.new_page(); ev = page.evaluate
            await page.add_init_script(WITH_API)
            await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(2200)
            await ctx.set_offline(True)
            await page.fill('#wel-input', 'Silver_Arrow'); await page.fill('#wel-pin', '5172'); await page.fill('#wel-input', 'Silver_Arrow'); await page.wait_for_timeout(900)
            m1 = await ev("document.getElementById('wel-msg').textContent")
            await page.click('#wel-confirm'); await page.wait_for_timeout(400)
            m2 = await ev("document.getElementById('wel-msg').textContent")
            check('offline: says it can’t check / reserve right now (no false "available")', 'Offline' in m1 and 'offline' in m2 and 'Available' not in m1, f'{m1} | {m2}')
            await ctx.set_offline(False)
            await ctx.close()

            # ================= D. controller + keyboard navigation =================
            ctx = await b.new_context(**V)
            page = await ctx.new_page(); ev = page.evaluate
            await page.add_init_script(NO_SPLASH); await page.add_init_script(FAKE)
            await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(2200)
            async def press(i):
                await ev(f'__set({i}, true)'); await page.wait_for_timeout(70); await ev(f'__set({i}, false)'); await page.wait_for_timeout(90)
            await ev('__padOn = true'); await page.wait_for_timeout(200)
            await ev('document.activeElement && document.activeElement.blur()')
            await press(13)  # D-pad down
            f1 = await ev("(document.querySelector('.pad-focus') || {}).id")
            await press(13)
            f2 = await ev("(document.querySelector('.pad-focus') || {}).id")
            check('controller: D-pad moves the highlight over the name screen', f1 and f2 and f1 != f2, f'{f1} → {f2}')
            for _ in range(4):
                if await ev("(document.querySelector('.pad-focus') || {}).id") == 'wel-suggest': break
                await press(13)
            await press(CROSS); await page.wait_for_timeout(150)
            val = await ev("document.getElementById('wel-input').value")
            for _ in range(4):
                if await ev("(document.querySelector('.pad-focus') || {}).id") == 'wel-confirm': break
                await press(12)
            await press(CROSS); await page.wait_for_timeout(500)
            check('controller only: Suggest → Confirm registers a name without typing', val and (await ev('LongDrive.storage.data.player'))['handle'] == val
                  and not await ev("document.getElementById('scr-welcome').classList.contains('on')"), val)
            check('…and ✕ did not also start a run', await ev('LongDrive.state.current') == 'ready')
            await ctx.close()

            ctx = await b.new_context(**V)
            page = await ctx.new_page(); ev = page.evaluate
            await page.add_init_script(NO_SPLASH)
            await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(2200)
            await page.keyboard.type('Key_Board')
            await page.keyboard.press('Enter'); await page.wait_for_timeout(400)
            check('keyboard: the field is focused on open; type + Enter registers', (await ev('LongDrive.storage.data.player'))['handle'] == 'Key_Board')
            await ctx.close()
            await b.close()
    finally:
        srv.terminate()

    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed  (Chrome; registry = real worker code on local SQLite, not the deployed service; controller SIMULATED)')
    sys.exit(1 if bad else 0)

asyncio.run(main())
