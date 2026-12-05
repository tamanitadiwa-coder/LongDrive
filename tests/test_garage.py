# Browser tests: main menu + Garage (Stage 2.5). Chrome, emulated iPhone
# viewport; controller is SIMULATED. Not a physical device.
import asyncio, json, os, sys
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import OUT, LAUNCH, BASE

results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

NO_SPLASH = "window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'"
FAKE_PAD = """(() => {
  const mk = () => ({ pressed: false, value: 0, touched: false });
  window.__pad = { id: 'Xbox Wireless Controller (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard',
                   axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, mk), timestamp: 0 };
  let on = false;
  Object.defineProperty(window, '__padOn', { configurable: true, get: () => on, set: (v) => { on = v; setTimeout(() => window.dispatchEvent(new Event('gamepadconnected')), 0); } });
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [on ? window.__pad : null, null, null, null] });
  window.__set = (i, v) => { __pad.buttons[i].pressed = v; __pad.buttons[i].value = v ? 1 : 0; };
})()"""
V1 = {'version': 1, 'best': 4321, 'settings': {'sound': True}, 'stats': {'runs': 37, 'nearMisses': 40, 'bestCombo': 6},
      'career': {'score': 52000, 'ghostCapacity': 3, 'lastRunId': 'abc'}}
CRASH = """(() => { const g = LongDrive.game; g.traffic.cars.push({ id: Math.random(), type: 'sedan', color: 'red', lane: g.player.lane,
  lat: (g.player.lane - 1) * 3.6, len: 4.64, w: 1.62, z: g.dist + 10, prevZ: g.dist + 10, v: 3, passed: false }); })()"""
# fraction of reddish pixels around the player's car on the game canvas
CAR_RED = """(() => { const g = LongDrive.game, v = g.view, r = LongDrive.renderer; const c = r.ctx.canvas, k = c.width / v.W;
  const x0 = Math.round((v.x(g.player.lat, 0) - 20) * k), y0 = Math.round((v.Yp - 60) * k), w = Math.round(40 * k), h = Math.round(70 * k);
  const d = r.ctx.getImageData(x0, y0, w, h).data; let red = 0, n = 0;
  for (let i = 0; i < d.length; i += 16) { n++; if (d[i] > 110 && d[i] > d[i + 1] * 2.2 && d[i] > d[i + 2] * 2.2) red++; } return red / n; })()"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)
        ctx = await b.new_context(viewport={'width': 393, 'height': 852}, device_scale_factor=2, is_mobile=True, has_touch=True); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        # an EXISTING player: a v1 save written by v0.3.2
        await ctx.add_init_script(f"if (!localStorage.getItem('longdrive.save')) localStorage.setItem('longdrive.save', {json.dumps(json.dumps(V1))});")
        page = await ctx.new_page(); ev = page.evaluate
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        reqs = []; page.on('request', lambda r: '/assets/garage/' in r.url and reqs.append(r.url.split('/')[-1].split('?')[0]))
        await page.add_init_script(NO_SPLASH); await page.add_init_script(FAKE_PAD)
        await page.goto(BASE + '?debug=1&seed=5'); await page.wait_for_timeout(2500)
        D = lambda: ev('LongDrive.storage.data')
        d = await D()

        # ---------- existing player migration (in the real game) ----------
        check('existing player: best, Ghost storage, career and runs kept', d['best'] == 4321 and d['career']['ghostCapacity'] == 3 and d['career']['score'] == 52000 and d['stats']['runs'] == 37)
        check('existing player: keeps the coupe (owned + selected) and drives it', d['garage']['owned']['coupe'] and d['garage']['selected'] == 'coupe' and await ev("LongDrive.game.playerCar.id") == 'coupe')
        check('existing player: earlier runs credited (estimated distance) → Veloce unlocked from past driving', d['career']['distance'] == 46000 and d['garage']['owned']['veloce'] and not d['garage']['owned']['furia'])
        check('existing player: the original v1 save kept untouched', await ev("localStorage.getItem('longdrive.save.v1')") == json.dumps(V1, separators=(',', ':')) or json.loads(await ev("localStorage.getItem('longdrive.save.v1')")) == V1)

        # ---------- main menu ----------
        names = await ev("[...document.querySelectorAll('#scr-start .menu button')].filter(b => !b.hidden && b.offsetParent !== null).map(b => b.textContent)")
        check('main menu: Play / Garage / Records / Settings', names == ['Play', 'Garage', 'Records', 'Settings'], str(names))
        check('no garage art is loaded before the Garage is opened', reqs == [], str(reqs))
        await page.click('#menu-settings'); await page.wait_for_timeout(250)
        check('Settings opens the sound settings', await ev("document.getElementById('scr-sound').classList.contains('on')"))
        await page.click('#snd-done'); await page.wait_for_timeout(200)

        # ---------- garage ----------
        await page.click('#menu-garage'); await page.wait_for_timeout(250)
        loaded_first = list(reqs)
        await page.wait_for_timeout(1400)
        check('Garage opens as a full screen (start screen hidden), on the selected car', await ev("LongDrive.garage.open && !document.getElementById('scr-start').classList.contains('on')") and
              await ev("document.getElementById('gar-name').textContent") == 'Arrow')
        check('preview art loads on demand: only the car on show first', loaded_first in (['garage.json', 'coupe.webp'], ['coupe.webp', 'garage.json'], ['garage.json'], []), str(loaded_first))
        check('…neighbours a moment later, never the whole collection at once', set(reqs) <= {'garage.json', 'coupe.webp', 'veloce.webp', 'kestrel.webp'} and 'furia.webp' not in reqs, str(reqs))
        check('turntable frames ready', await ev('LongDrive.garage.framesReady'))
        check('selected car shows "Drive"; stats and total distance shown', await ev("document.getElementById('gar-action').textContent") == 'Drive' and
              'AGILITY' in await ev("document.getElementById('gar-stats').textContent") and await ev("document.getElementById('gar-total').textContent") == 'TOTAL 46.0 KM')
        await page.screenshot(path=os.path.join(OUT, 'garage-arrow.png'))
        # paint
        await page.click('.gar-swatch[data-paint="red"]'); await page.wait_for_timeout(500)
        check('paint: Racing Red (earned at 10 km) saved for the coupe, preview updated', (await D())['garage']['paint']['coupe'] == 'red' and await ev("document.querySelector('.gar-swatch.on').dataset.paint") == 'red'
              and await ev("document.getElementById('gar-paint-name').textContent") == 'Racing Red')
        # browse to a locked car (Furia: 60 km)
        await page.click('#gar-next'); await page.wait_for_timeout(300)
        check('next: Veloce (unlocked from past driving) → "Select"', await ev("document.getElementById('gar-name').textContent") == 'Veloce' and await ev("document.getElementById('gar-action').textContent") == 'Select')
        await page.click('#gar-next'); await page.wait_for_timeout(400)
        st = await ev("[document.getElementById('gar-name').textContent, document.getElementById('gar-status').textContent, document.getElementById('gar-action').disabled, document.getElementById('gar-prog-text').textContent, [...document.querySelectorAll('.gar-swatch')].every(b => b.disabled)]")
        check('locked car (Furia): status with the distance needed, progress, action + paint disabled', st[0] == 'Furia' and 'LOCKED' in st[1] and '60 KM' in st[1] and st[2] and st[3] == '46.0 / 60 KM' and st[4], str(st))
        await page.screenshot(path=os.path.join(OUT, 'garage-locked.png'))
        await page.click('#gar-action', force=True); await ev("LongDrive.garage.action()")
        check('locked car cannot be selected (button or keyboard/controller action)', (await D())['garage']['selected'] == 'coupe')
        # back to Veloce and select it
        await page.click('#gar-prev'); await page.wait_for_timeout(300)
        await page.click('#gar-action'); await page.wait_for_timeout(700)
        check('Select Veloce → saved, button becomes "Drive", game uses it', (await D())['garage']['selected'] == 'veloce' and await ev("document.getElementById('gar-action').textContent") == 'Drive'
              and await ev("LongDrive.game.playerCar.id") == 'veloce' and await ev("LongDrive.game.P.w") == 1.78)
        await page.click('.gar-swatch[data-paint="red"]'); await page.wait_for_timeout(500)
        # Drive → gameplay with that car
        await page.click('#gar-action'); await page.wait_for_timeout(700)
        check('Drive → garage closes, run starts with the selected car', not await ev('LongDrive.garage.open') and await ev('LongDrive.state.current') == 'playing'
              and await ev('LongDrive.game.playerCar.id') == 'veloce' and await ev('LongDrive.game.player.laneChangeSec') == 0.165)
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0'); await page.wait_for_timeout(300)
        red = await ev(CAR_RED)
        check('the selected paint (Rosso) is what you drive', red > 0.15, f'{red:.2f} of the car area red')
        await page.screenshot(path=os.path.join(OUT, 'garage-ingame-veloce.png'))

        # ---------- distance accumulates; crash/restart never resets ----------
        d0 = (await D())['career']['distance']
        await page.wait_for_timeout(2000)
        await ev(CRASH)
        for _ in range(60):
            if await ev("LongDrive.state.current") == 'gameOver': break
            await page.wait_for_timeout(50)
        run = await ev('LongDrive.lastResult.distance')
        d1 = (await D())['career']['distance']
        check('finished run adds its distance to the career total', run > 40 and d1 == d0 + run, f'{d0} + {run} = {d1}')
        await page.keyboard.press('Space'); await page.wait_for_timeout(400)
        check('restart: collection, selection and distance untouched', (await D())['career']['distance'] == d1 and (await D())['garage']['selected'] == 'veloce' and await ev('LongDrive.game.playerCar.id') == 'veloce')
        # unlock during a run → game over shows it
        await ev(f"LongDrive.storage.data.career.distance = {60 * 1000 - 10}")
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')
        await page.wait_for_timeout(1500); await ev(CRASH)
        for _ in range(60):
            if await ev("LongDrive.state.current") == 'gameOver': break
            await page.wait_for_timeout(50)
        check('crossing a threshold: game over says "NEW CAR UNLOCKED · FURIA"', 'NEW CAR UNLOCKED · FURIA' in await ev("document.getElementById('over-unlock').textContent") and (await D())['garage']['owned']['furia'])
        await page.screenshot(path=os.path.join(OUT, 'garage-unlock.png'))
        # Menu from game over → garage
        await page.click('#btn-menu-over'); await page.wait_for_timeout(300)
        check('game over → Menu → main menu', await ev('LongDrive.state.current') == 'ready' and await ev("document.getElementById('scr-start').classList.contains('on')"))

        # ---------- persistence across a reload ----------
        await page.reload(); await page.wait_for_timeout(2500)
        d = await D()
        check('after reopening: selection, paints, unlocks and distance restored', d['garage']['selected'] == 'veloce' and d['garage']['paint']['veloce'] == 'red' and d['garage']['paint']['coupe'] == 'red'
              and d['garage']['owned']['furia'] and await ev('LongDrive.game.playerCar.id') == 'veloce')

        # ---------- keyboard ----------
        await page.click('#menu-garage'); await page.wait_for_timeout(600)
        await page.keyboard.press('ArrowRight'); await page.wait_for_timeout(250)
        check('keyboard: → browses to the next car', await ev("document.getElementById('gar-name').textContent") == 'Furia')
        await page.keyboard.press('Enter'); await page.wait_for_timeout(500)
        check('keyboard: Enter selects an owned car', (await D())['garage']['selected'] == 'furia')
        await page.keyboard.press('Escape'); await page.wait_for_timeout(300)
        check('keyboard: Esc returns to the menu (no run started)', not await ev('LongDrive.garage.open') and await ev('LongDrive.state.current') == 'ready')

        # ---------- controller (simulated) ----------
        async def press(i, hold=60):
            await ev(f'__set({i}, true)'); await page.wait_for_timeout(hold); await ev(f'__set({i}, false)'); await page.wait_for_timeout(90)
        await ev('__padOn = true'); await page.wait_for_timeout(300)
        foc = lambda: ev("(document.querySelector('.pad-focus') || {}).id || ''")
        await press(13); await press(13)  # ↓ ↓ → Garage
        check('controller: ↓ highlights the menu (Play → Garage)', await foc() == 'menu-garage', await foc())
        await press(0); await page.wait_for_timeout(500)
        check('controller: A opens the Garage', await ev('LongDrive.garage.open'))
        n0 = await ev("document.getElementById('gar-name').textContent")
        await press(15); await page.wait_for_timeout(200)
        n1 = await ev("document.getElementById('gar-name').textContent")
        await press(14); await page.wait_for_timeout(200)
        check('controller: D-pad →/← browse cars', n0 == 'Furia' and n1 == 'Atlas' and await ev("document.getElementById('gar-name').textContent") == 'Furia', f'{n0} → {n1}')
        for _ in range(4): await press(13)          # ↓×4: Back, ‹, ›, first swatch
        for _ in range(3): await press(15)          # →×3 along the swatches: white, silver, graphite, black
        check('controller: highlight reaches the paint swatches', await ev("(document.querySelector('.pad-focus') || {dataset:{}}).dataset.paint") == 'black')
        await press(0); await page.wait_for_timeout(500)
        check('controller: highlight a paint swatch + A → paint changed', (await D())['garage']['paint']['furia'] == 'black', (await D())['garage']['paint']['furia'])
        await press(1); await page.wait_for_timeout(300)
        check('controller: B returns to the menu', not await ev('LongDrive.garage.open') and await ev('LongDrive.state.current') == 'ready')
        await ev("document.querySelectorAll('.pad-focus').forEach(n => n.classList.remove('pad-focus'))")
        await press(0); await page.wait_for_timeout(500)
        check('controller: A on the menu (nothing highlighted) → Play with the selected car', await ev('LongDrive.state.current') == 'playing' and await ev('LongDrive.game.playerCar.id') == 'furia')
        await ev('LongDrive.game.ghost.charges = 1'); await press(0); await page.wait_for_timeout(100)
        check('controller: in a run A is still Ghost (mapping unchanged)', await ev('LongDrive.game.ghost.active'))
        check('no page errors', not errs, '; '.join(errs))
        await ctx.close()

        # ---------- new player ----------
        ctx = await b.new_context(viewport={'width': 375, 'height': 667}, device_scale_factor=2, is_mobile=True, has_touch=True); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        page = await ctx.new_page(); ev = page.evaluate
        await page.add_init_script(NO_SPLASH)
        await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(2500)
        d = await ev('LongDrive.storage.data')
        check('new player: only the starter coupe, 0 km, nothing granted for opening the game',
              d['career']['distance'] == 0 and [k for k, v in d['garage']['owned'].items() if v] == ['coupe'])
        await page.click('#menu-garage'); await page.wait_for_timeout(1500)
        await page.screenshot(path=os.path.join(OUT, 'garage-se.png'))
        box = await ev("(() => { const r = document.getElementById('gar-action').getBoundingClientRect(); return [r.top, r.bottom]; })()")
        check('iPhone SE size: the whole Garage fits on screen (action button visible)', box[1] <= 667, str(box))
        await ctx.close()

        # ---------- offline: garage art comes from the service-worker cache ----------
        ctx = await b.new_context(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        page = await ctx.new_page(); ev = page.evaluate
        await page.add_init_script(NO_SPLASH)
        await page.goto(BASE + '?sw=1&debug=1')
        await page.wait_for_function('!!navigator.serviceWorker.controller', timeout=15000)
        for _ in range(40):
            if await ev("caches.keys().then(k => k.length ? caches.open(k[0]).then(c => c.match('assets/garage/kestrel.webp', { ignoreSearch: true })).then(Boolean) : false)"): break
            await page.wait_for_timeout(250)
        await ctx.set_offline(True)
        await page.goto(BASE + '?sw=1&debug=1'); await page.wait_for_timeout(2500)
        await page.click('#menu-garage'); await page.wait_for_timeout(1200)
        ok1 = await ev('LongDrive.garage.framesReady')
        for _ in range(4): await page.click('#gar-next'); await page.wait_for_timeout(900)
        check('offline: the Garage and every turntable load from the cache', ok1 and await ev('LongDrive.garage.framesReady') and await ev("document.getElementById('gar-name').textContent") == 'Kestrel GT' and not await ev('navigator.onLine'))
        await ctx.close()
        await b.close()

    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed  (Chrome, emulated iPhone viewports; controller SIMULATED)')
    sys.exit(1 if bad else 0)

asyncio.run(main())
