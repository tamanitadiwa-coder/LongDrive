# Browser tests: steering feedback (touch "joystick" + controller stick) and
# the automatic save journey (play → menu → refresh → reopen).
# Chrome with emulated phones. Vibration and rumble are SIMULATED (recorded
# calls): nothing here can feel a real motor, and iPhone's switch tick
# cannot be produced or observed outside a physical iPhone.
import asyncio, json, os, sys
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import OUT, LAUNCH, BASE

results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

_g = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'test_gamepad.py')).read()
_i = _g.index('FAKE = """') + len('FAKE = """')
FAKE = _g[_i:_g.index('"""', _i)]
INIT = "window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Stick_Rider'"
V = dict(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
# records each vibrate() call and WHICH event it happened inside (window.event)
VIBE = """window.__vib = []; Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (p) => { window.__vib.push({ p: JSON.stringify(p), in: window.event ? window.event.type : '' }); return true; } });"""
NOVIBE = """try { delete Navigator.prototype.vibrate; } catch (_) {} Object.defineProperty(navigator, 'vibrate', { configurable: true, value: undefined });"""
# iPhone: notes every toggle of a hidden <input switch> and the touch event it happened inside
SWITCHSPY = """window.__ticks = []; window.__inEv = '';
  for (const t of ['pointerdown', 'pointermove', 'pointerup']) {
    window.addEventListener(t, () => { window.__inEv = t; }, true);
    window.addEventListener(t, () => { window.__inEv = ''; }, false);
  }
  document.addEventListener('click', (e) => { const i = e.target; if (i && i.type === 'checkbox' && i.hasAttribute('switch')) window.__ticks.push(window.__inEv); }, true);"""
RUMBLE = """window.__rumble = []; setTimeout(() => { window.__pad.vibrationActuator = { playEffect: (t, o) => { window.__rumble.push(o.duration + ':' + o.strongMagnitude + ':' + o.weakMagnitude); return Promise.resolve('complete'); }, reset: () => Promise.resolve('complete') }; }, 0);"""


async def touch(cdp, typ, pts):
    await cdp.send('Input.dispatchTouchEvent', {'type': typ, 'touchPoints': [{'x': x, 'y': y, 'id': 0} for (x, y) in pts]})

async def swipe(cdp, x0, y0, dx, steps=4):
    await touch(cdp, 'touchStart', [(x0, y0)])
    for i in range(1, steps + 1):
        await asyncio.sleep(0.01); await touch(cdp, 'touchMove', [(x0 + dx * i / steps, y0)])
    await touch(cdp, 'touchEnd', [])

async def wait_state(ev, name, ms=4000):
    for _ in range(ms // 50):
        if await ev('LongDrive.state.current') == name: return True
        await asyncio.sleep(0.05)
    return False


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)

        # ================= Android-like phone (has navigator.vibrate) =================
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT); await ctx.add_init_script(VIBE)
        page = await ctx.new_page(); ev = page.evaluate; cdp = await ctx.new_cdp_session(page)
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(BASE + '?debug=1&seed=21'); await page.wait_for_timeout(2200)
        await ev("LongDrive.game.trafficEnabled = false")
        await page.click('#menu-play'); await wait_state(ev, 'playing'); await page.wait_for_timeout(600)
        await ev("window.__vib.length = 0")
        # finger down and HOLD for 1.5 s
        await touch(cdp, 'touchStart', [(200, 600)]); await page.wait_for_timeout(1500)
        held = await ev("window.__vib.slice()")
        check('finger touches the steering surface: ONE short pulse, inside the touch event', len(held) == 1 and held[0]['p'] == '[10]' and held[0]['in'] == 'pointerdown', json.dumps(held))
        check('holding the finger still: no further vibration (nothing per frame)', len(held) == 1)
        # move right far enough to change lane (same finger)
        lane0 = await ev('LongDrive.game.player.lane')
        for i in range(1, 5):
            await touch(cdp, 'touchMove', [(200 + 15 * i, 600)]); await asyncio.sleep(0.01)
        await page.wait_for_timeout(120)
        v = await ev("window.__vib.slice()")
        check('the swipe changes lane: one lane pulse, inside the move event', len(v) == 2 and v[1]['p'] == '[16]' and v[1]['in'] == 'pointermove', json.dumps(v))
        check('…and the car really changes lane (steering unaffected)', await ev('LongDrive.game.player.targetLane ?? LongDrive.game.player.lane') != lane0 or await ev('LongDrive.game.player.lane') != lane0)
        # keep dragging the same finger, then lift
        for i in range(5, 10):
            await touch(cdp, 'touchMove', [(200 + 15 * i, 600)]); await asyncio.sleep(0.01)
        await touch(cdp, 'touchEnd', []); await page.wait_for_timeout(300)
        check('dragging on and lifting: no extra pulses (one lane change per swipe, as before)', await ev("window.__vib.length") == 2, str(await ev("window.__vib.length")))
        # five quick swipes
        await ev("window.__vib.length = 0")
        for k in range(5):
            await swipe(cdp, 200, 600, -70 if k % 2 else 70); await page.wait_for_timeout(260)
        n = await ev("window.__vib.length")
        check('5 separate swipes: a touch pulse + a lane pulse each (10 short pulses, never continuous)', n == 10, str(await ev("window.__vib.map(v => v.p).join(' ')")))
        check('Android-like phone: no on-screen ring needed (the phone vibrates)', await ev("LongDrive.touchFx ? 0 : 0") == 0 and await ev("document.querySelector('.tfx-ring').getAnimations().length") == 0)
        # menus: touching the screen outside a run does nothing
        await page.keyboard.press('Escape'); await wait_state(ev, 'paused'); await ev("window.__vib.length = 0")
        await touch(cdp, 'touchStart', [(30, 300)]); await touch(cdp, 'touchEnd', []); await page.wait_for_timeout(200)
        check('paused: touching the screen does not vibrate', await ev("window.__vib.length") == 0)
        await page.click('#btn-resume'); await wait_state(ev, 'playing')
        # Vibration off in Settings
        await ev("LongDrive.storage.setSetting('haptics', false)"); await ev("window.__vib.length = 0")
        await swipe(cdp, 200, 600, 70); await page.wait_for_timeout(250)
        check('Vibration off: swipes never vibrate…', await ev("window.__vib.length") == 0)
        check('…and the on-screen touch ring answers instead', await ev("LongDrive.haptics && document.querySelector('.tfx-ring').getAnimations().length + document.querySelector('.tfx-streak').getAnimations().length") >= 1)
        await ev("LongDrive.storage.setSetting('haptics', true)")
        check('no script errors', not errs, '; '.join(errs)[:200])
        await ctx.close()

        # ================= iPhone-like (no vibration API, iPhone Safari) =================
        ctx = await b.new_context(**V, user_agent=IPHONE_UA); await ctx.add_init_script(INIT); await ctx.add_init_script(NOVIBE); await ctx.add_init_script(SWITCHSPY)
        page = await ctx.new_page(); ev = page.evaluate; cdp = await ctx.new_cdp_session(page)
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(BASE + '?debug=1&seed=22'); await page.wait_for_timeout(2200)
        sup = await ev('LongDrive.haptics.support()')
        check('iPhone: the game knows the phone cannot vibrate (no fake support)', sup['phone'] is False and sup['ios'] is True and sup['any'] is False, json.dumps(sup))
        note = await ev("document.getElementById('haptics-note').textContent")
        check('…Settings says so plainly (no phone vibration, no controller rumble, touch ring instead)', 'can’t vibrate' in note and 'touch ring' in note, note)
        await ev("LongDrive.game.trafficEnabled = false")
        await page.click('#menu-play'); await wait_state(ev, 'playing'); await page.wait_for_timeout(600)
        await ev("window.__ticks.length = 0")
        await touch(cdp, 'touchStart', [(200, 600)]); await page.wait_for_timeout(60)
        ring = await ev("(() => { const r = document.querySelector('.tfx-ring'); const a = r.getAnimations(); return { anims: a.length, left: r.style.left, top: r.style.top }; })()")
        check('touch down: the ring appears under the finger at once', ring['anims'] >= 1 and ring['left'] == '200px' and ring['top'] == '600px', json.dumps(ring))
        await page.wait_for_timeout(1200)
        check('touch down: iOS switch tick requested once, INSIDE the touch event (the only moment iOS allows it)', await ev("window.__ticks") == ['pointerdown'], str(await ev("window.__ticks")))
        for i in range(1, 5):
            await touch(cdp, 'touchMove', [(200 - 15 * i, 600)]); await asyncio.sleep(0.01)
        await page.wait_for_timeout(80)
        st = await ev("(() => { const s = document.querySelector('.tfx-streak'); return { anims: s.getAnimations().length, dir: s.dataset.dir }; })()")
        check('swipe: a chevron streak shoots out in the steer direction', st['anims'] >= 1 and st['dir'] == 'left', json.dumps(st))
        check('swipe: one more tick, inside the move event', await ev("window.__ticks") == ['pointerdown', 'pointermove'], str(await ev("window.__ticks")))
        await touch(cdp, 'touchEnd', []); await page.wait_for_timeout(300)
        check('lift: the ring fades away; no tick on lift', await ev("window.__ticks.length") == 2 and await ev("getComputedStyle(document.querySelector('.tfx-ring')).opacity") == '0')
        # the effect is cheap: frame time while swiping repeatedly
        await ev("window.__ft = []; let last = performance.now(); (function f(t) { window.__ft.push(t - last); last = t; if (window.__ft.length < 240) requestAnimationFrame(f); })(performance.now())")
        for k in range(8):
            await swipe(cdp, 200, 600, 70 if k % 2 else -70); await page.wait_for_timeout(180)
        await page.wait_for_timeout(1500)
        ft = await ev("window.__ft.slice(5)")
        slow = sum(1 for x in ft if x > 34)
        check('steering stays smooth with the effect running (Chrome, emulated phone)', ft and slow <= 3, f'{len(ft)} frames, {slow} over 34 ms')
        await page.screenshot(path=os.path.join(OUT, 'touch-fx-iphone.png'))
        await page.keyboard.press('Escape'); await wait_state(ev, 'paused')
        fx = await ev("[LongDrive.state.current, ...document.querySelector('.touch-fx').getAnimations({ subtree: true }).map(a => a.effect.target.className + ':' + a.playState)]")
        check('pause: the touch effect is cleared', fx == ['paused'], str(fx))
        check('no script errors', not errs, '; '.join(errs)[:200])
        await ctx.close()

        # ================= controller stick (simulated pad with rumble) =================
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT); await ctx.add_init_script(NOVIBE); await ctx.add_init_script(FAKE); await ctx.add_init_script(RUMBLE)
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE + '?debug=1&seed=23'); await page.wait_for_timeout(2000)
        await ev('__padOn = true'); await page.wait_for_timeout(400)
        await ev("LongDrive.game.trafficEnabled = false")
        await page.click('#menu-play'); await wait_state(ev, 'playing'); await page.wait_for_timeout(500)
        await ev("window.__rumble.length = 0; LongDrive.game.player.lane = 1")
        await ev('__stick(0.95)'); await page.wait_for_timeout(500)
        r1 = await ev("window.__rumble.slice()")
        check('stick pushed to steer: one rumble pulse, firm enough to feel (60 ms, not the old 25 ms / 22%)', r1 == ['60:0.2:0.55'], str(r1))
        check('stick HELD over: no more rumble (one per lane change)', await ev("window.__rumble.length") == 1)
        await ev('__stick(0)'); await page.wait_for_timeout(200); await ev('__stick(0.95)'); await page.wait_for_timeout(400)
        await ev('__stick(0)'); await page.wait_for_timeout(200); await ev('__stick(0.95)'); await page.wait_for_timeout(400)
        r2 = await ev("window.__rumble.slice()")
        check('stick against the edge of the road: a stronger "bump" instead', len(r2) == 3 and r2[2] == '70:0.35:0.6', str(r2))
        await ctx.close()

        # ================= automatic saving: play → menu → refresh → reopen =================
        ctx = await b.new_context(**V); await ctx.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true")
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE + '?debug=1&seed=31'); await page.wait_for_timeout(2200)
        # a real first launch: type a driver name
        await page.fill('#wel-input', 'Save_Tester'); await page.click('#wel-confirm'); await page.wait_for_timeout(800)
        check('first launch: welcome screen says progress saves automatically', 'automatically saves your progress' in await ev("document.getElementById('wel-save').textContent"))
        # 1-2. start a game and make progress
        await page.click('#menu-play'); await wait_state(ev, 'playing'); await page.wait_for_timeout(4000)
        await ev("""(() => { const g = LongDrive.game; g.trafficEnabled = false; g.traffic.cars.length = 0; const l = g.player.lane; const r = g.assets.vehicles.sedan.body;
          g.traffic.cars.push({ id: Math.random(), type: 'sedan', color: 'red', lane: l, lat: (l - 1) * 3.6, len: r.l, w: r.w, z: g.dist + 12, prevZ: g.dist + 12, v: 1, threat: false, close: false, passed: false }); })()""")
        await wait_state(ev, 'gameOver', 6000); await page.wait_for_timeout(800)
        run = await ev("({ best: LongDrive.storage.data.best, dist: LongDrive.storage.data.career.distance, runs: LongDrive.storage.data.stats.runs })")
        check('a real run counts: best score, distance and run count recorded', run['best'] > 0 and run['dist'] > 0 and run['runs'] == 1, json.dumps(run))
        # more progress, as many runs would give (SIMULATED career: 130 km), so cars and paints unlock
        await ev("LongDrive.storage.recordRun(5000, { distance: 130000, runId: 'sim-long', nearMisses: 12, bestCombo: 4 }); LongDrive.storage.unlockByDistance()")
        await ev("LongDrive.storage.selectCar('furia'); LongDrive.storage.setPaint('furia', 'midnight')")
        # settings
        await page.click('#btn-menu-over'); await wait_state(ev, 'ready'); await page.wait_for_timeout(400)
        await page.click('#menu-settings'); await page.wait_for_timeout(250)
        await page.click('#set-haptics'); await page.click('#np-onoff')
        await ev("const r = document.getElementById('snd-engine'); r.value = 35; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true }))")
        await page.wait_for_timeout(300)
        card = await ev("document.getElementById('save-card').innerText")
        check('Settings shows YOUR PROGRESS IS SAVED with the owner’s wording (automatic saving and Home Screen kept separate)',
              'YOUR PROGRESS IS SAVED' in card and 'automatically saves your progress on this device' in card and 'To keep LongDrive easily accessible, add it to your Home Screen' in card
              and 'same device and browser storage' in card, card[:160].replace('\n', ' | '))
        await page.screenshot(path=os.path.join(OUT, 'save-card.png'), full_page=False)
        await page.click('#snd-back'); await page.wait_for_timeout(300)  # 3. back to the menu
        before = await ev("""({ name: LongDrive.storage.data.player.handle || LongDrive.storage.data.player.name, best: LongDrive.storage.data.best,
          dist: LongDrive.storage.data.career.distance, runs: LongDrive.storage.data.stats.runs, cars: Object.keys(LongDrive.storage.data.garage.owned || {}).filter(k => LongDrive.storage.data.garage.owned[k]).sort(),
          car: LongDrive.storage.data.garage.selected, paint: LongDrive.storage.data.garage.paint.furia,
          paints: JSON.stringify(LongDrive.storage.data.garage.paints), records: JSON.stringify(LongDrive.storage.data.records),
          haptics: LongDrive.storage.data.settings.haptics, prefs: JSON.stringify([localStorage.getItem('longdrive.audio'), localStorage.getItem('longdrive.music')]) })""")
        # 4. refresh
        await page.reload(); await page.wait_for_timeout(2500)
        after_reload = await ev("""({ name: LongDrive.storage.data.player.handle || LongDrive.storage.data.player.name, best: LongDrive.storage.data.best,
          dist: LongDrive.storage.data.career.distance, runs: LongDrive.storage.data.stats.runs, cars: Object.keys(LongDrive.storage.data.garage.owned || {}).filter(k => LongDrive.storage.data.garage.owned[k]).sort(),
          car: LongDrive.storage.data.garage.selected, paint: LongDrive.storage.data.garage.paint.furia,
          paints: JSON.stringify(LongDrive.storage.data.garage.paints), records: JSON.stringify(LongDrive.storage.data.records),
          haptics: LongDrive.storage.data.settings.haptics, prefs: JSON.stringify([localStorage.getItem('longdrive.audio'), localStorage.getItem('longdrive.music')]) })""")
        diff = {k: (before[k], after_reload[k]) for k in before if before[k] != after_reload[k]}
        check('refresh: name, best, distance, runs, cars, chosen car + paint, paints, records, settings all identical', not diff, json.dumps(diff)[:300])
        check('refresh: no name screen again; straight to the menu as the same driver', not await ev("document.getElementById('scr-welcome').classList.contains('on')") and await ev('LongDrive.state.current') == 'ready')
        # 5. close the game completely and reopen it (new tab, same device storage)
        await page.close()
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE + '?debug=1&seed=32'); await page.wait_for_timeout(2500)
        after_reopen = await ev("""({ name: LongDrive.storage.data.player.handle || LongDrive.storage.data.player.name, best: LongDrive.storage.data.best,
          dist: LongDrive.storage.data.career.distance, runs: LongDrive.storage.data.stats.runs, cars: Object.keys(LongDrive.storage.data.garage.owned || {}).filter(k => LongDrive.storage.data.garage.owned[k]).sort(),
          car: LongDrive.storage.data.garage.selected, paint: LongDrive.storage.data.garage.paint.furia,
          paints: JSON.stringify(LongDrive.storage.data.garage.paints), records: JSON.stringify(LongDrive.storage.data.records),
          haptics: LongDrive.storage.data.settings.haptics, prefs: JSON.stringify([localStorage.getItem('longdrive.audio'), localStorage.getItem('longdrive.music')]) })""")
        diff = {k: (before[k], after_reopen[k]) for k in before if before[k] != after_reopen[k]}
        check('close and reopen: everything restored exactly', not diff, json.dumps(diff)[:300])
        ui = await ev("""({ best: document.body.innerText.includes(String(LongDrive.storage.data.best)), vib: document.getElementById('set-haptics').textContent,
          eng: document.getElementById('snd-engine').value, music: document.getElementById('np-onoff').textContent, car: LongDrive.storage.data.garage.selected })""")
        check('…and the screens show it: Vibration off, engine 35, music off, Furia selected', ui['vib'] == 'Vibration off' and ui['eng'] == '35' and 'off' in ui['music'].lower() and ui['car'] == 'furia', json.dumps(ui))
        check('the data contains what was earned: Furia owned, 130+ km, 2 runs, driver Save_Tester',
              'furia' in after_reopen['cars'] and after_reopen['dist'] >= 130000 and after_reopen['runs'] == 2 and after_reopen['name'].lower().replace('_', '') == 'savetester', json.dumps(after_reopen)[:240])
        texts = await ev("document.body.innerText")
        check('no technical save data on screen (no storage names, checksums, revision or run ids)', not any(w in texts for w in ('localStorage', 'IndexedDB', 'checksum', '_sum', 'sim-long', 'rev ', 'schema')))
        await ctx.close()

        await b.close()
    failed = results.count(False)
    print(f'\n{len(results) - failed}/{len(results)} passed  (Chrome, emulated phones; vibration, rumble and the iOS tick are SIMULATED — not felt on a real device)')
    sys.exit(1 if failed else 0)

asyncio.run(main())
