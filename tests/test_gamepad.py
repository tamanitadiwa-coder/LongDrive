# SIMULATED controller tests: fake gamepads replace navigator.getGamepads().
# This exercises LongDrive's controller logic (standard + non-standard
# mappings, several pads) — not a physical DualShock 4 / DualSense / Xbox
# pad, nor Safari's or Firefox's own Gamepad implementations.
import asyncio, sys
from playwright.async_api import async_playwright
import os, sys as _sys; _sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import ROOT, OUT, LAUNCH, BASE as _BASE

BASE = _BASE + '?debug=1&seed=3'
results = []
def check(name, ok, detail=''):
    results.append(ok); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

FAKE = """(() => {
  const mk = () => ({ pressed: false, value: 0, touched: false });
  window.__pad = { id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', index: 0, connected: true,
                   mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, mk), timestamp: 0 };
  // Connecting / disconnecting fires the same window events a browser fires.
  let on = false;
  Object.defineProperty(window, '__padOn', { configurable: true, get: () => on, set: (v) => {
    on = v; setTimeout(() => window.dispatchEvent(new Event(v ? 'gamepadconnected' : 'gamepaddisconnected')), 0); } });
  const others = [null, null, null];
  window.__others = new Proxy(others, { set(t, k, v) { t[k] = v; setTimeout(() => window.dispatchEvent(new Event(v ? 'gamepadconnected' : 'gamepaddisconnected')), 0); return true; } });
  window.__mkPad = (id, mapping, nb, na, index) => ({ id, index, connected: true, mapping, axes: Array(na).fill(0),
    buttons: Array.from({ length: nb }, mk), timestamp: 0 });
  window.__getCalls = 0;
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => { window.__getCalls++; return [on ? window.__pad : null, ...others]; } });
  window.__set = (i, on) => { __pad.buttons[i].pressed = on; __pad.buttons[i].value = on ? 1 : 0; __pad.timestamp++; };
  window.__stick = (x) => { __pad.axes[0] = x; __pad.timestamp++; };
})()"""

CROSS, OPTIONS, LEFT, RIGHT = 0, 9, 14, 15

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)
        ctx = await b.new_context(viewport={'width': 393, 'height': 852}, device_scale_factor=3, is_mobile=True, has_touch=True); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        page = await ctx.new_page(); ev = page.evaluate
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        await page.add_init_script(FAKE)
        await page.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        await page.goto(BASE); await page.wait_for_timeout(1800)
        w = page.wait_for_timeout
        lane = lambda: ev('LongDrive.game.player.lane')
        st = lambda: ev('LongDrive.state.current')
        async def press(i, hold=60):
            await ev(f'__set({i}, true)'); await w(hold); await ev(f'__set({i}, false)'); await w(60)

        # --- no controller
        check('no controller: overlay says none, glyph hidden', 'controller: none' in await ev("document.getElementById('debug').textContent")
              and not await ev("document.getElementById('hud-pad').classList.contains('on')"))

        # --- connect while ✕ is already held: absorbed, does NOT start
        await ev('__set(0, true); __padOn = true'); await w(200)
        check('connect: detected, toast (with the Ghost button) + glyph shown', await ev("LongDrive.pad.info.connected && document.getElementById('hud-toast').textContent === 'Controller connected · ✕ / A = Ghost' && document.getElementById('hud-pad').classList.contains('on')"))
        check('connect: prompts switch to controller wording', await ev("document.getElementById('start-cta').textContent") == 'Tap or press ✕ / A')
        check('connect: a button already held at connection is ignored', await st() == 'ready')
        await ev('__set(0, false)'); await w(80)

        # --- steering before the run starts is ignored
        await press(LEFT); await press(RIGHT); await ev('__stick(0.95)'); await w(80); await ev('__stick(0)'); await w(80)
        check('start screen: D-pad / stick do nothing, nothing queued', await st() == 'ready' and await ev('LongDrive.input.lanes.length') == 0)

        # --- ✕ starts
        await press(CROSS); await w(100)
        check('✕ starts the game', await st() == 'playing')
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')
        await w(300)

        # --- D-pad
        await press(LEFT); await w(250)
        check('D-pad ← → one lane left', await lane() == 0)
        await ev(f'__set({RIGHT}, true)'); await w(1500)
        check('D-pad → held 1.5 s → exactly ONE lane', await lane() == 1, f'lane {await lane()}')
        await ev(f'__set({RIGHT}, false)'); await w(250)
        await press(RIGHT); await w(250)
        check('D-pad → again after release → next lane', await lane() == 2)
        sent0 = await ev('LongDrive.pad.info.sent')
        await press(RIGHT); await w(250)
        check('D-pad → at the road edge: stays in lane', await lane() == 2)

        # --- stick: drift, deadzone, hold, jitter
        await ev('__stick(-0.28)'); await w(1200)
        check('stick drift (−0.28 for 1.2 s) → no lane change', await lane() == 2)
        await ev('__stick(-0.5)'); await w(600)
        check('stick at −0.5 (below the 0.6 threshold) → no lane change', await lane() == 2)
        await ev('__stick(-0.92)'); await w(1500)
        check('stick held full left 1.5 s → exactly ONE lane', await lane() == 1, f'lane {await lane()}')
        for v in [-0.45, -0.75, -0.4, -0.7, -0.42, -0.8, -0.36, -0.66] * 2:
            await ev(f'__stick({v})'); await w(35)
        await w(250)
        check('stick jitter between −0.36 and −0.8 → no extra lanes (hysteresis)', await lane() == 1, f'lane {await lane()}')
        await ev('__stick(0)'); await w(80); await ev('__stick(-0.9)'); await w(250)
        check('return to centre, push again → one more lane', await lane() == 0)
        await ev('__stick(0)'); await w(200)
        # flick straight across: left was latched, now hard right
        await ev('__stick(0.95)'); await w(250)
        check('stick flicked across to the right → one lane right', await lane() == 1)
        await ev('__stick(0)'); await w(200)
        # D-pad and stick in the same instant → one lane (cooldown)
        await ev(f'__set({RIGHT}, true); __stick(0.95)'); await w(300)
        check('D-pad + stick at the same moment → ONE lane, not two', await lane() == 2, f'lane {await lane()}')
        await ev(f'__set({RIGHT}, false); __stick(0)'); await w(200)
        q = await ev('LongDrive.input.lanes.length')
        check('nothing left queued after held inputs', q == 0, str(q))

        # --- pause with OPTIONS; controller steering blocked while paused
        await press(OPTIONS); await w(100)
        check('OPTIONS pauses', await st() == 'paused')
        await press(LEFT); await press(LEFT); await ev('__stick(-0.95)'); await w(200); await ev('__stick(0)'); await w(100)
        check('while paused: D-pad / stick ignored', await lane() == 2 and await ev('LongDrive.input.lanes.length') == 0)
        await press(OPTIONS); await w(300)
        check('OPTIONS resumes — and nothing pressed during pause leaks in', await st() == 'playing' and await lane() == 2)
        await press(OPTIONS); await w(100); await press(CROSS); await w(150)
        check('✕ also resumes from pause', await st() == 'playing')

        # --- swipes still work with a controller connected
        cdp = await ctx.new_cdp_session(page)
        for typ, pts in [('touchStart', [(200, 500)]), ('touchMove', [(170, 501)]), ('touchMove', [(150, 502)]), ('touchEnd', [])]:
            await cdp.send('Input.dispatchTouchEvent', {'type': typ, 'touchPoints': [{'x': x, 'y': y} for x, y in pts]})
            await asyncio.sleep(0.01)
        await w(250)
        check('swipe still works with a controller connected', await lane() == 1)
        await page.keyboard.press('ArrowRight'); await w(250)
        check('keyboard still works with a controller connected', await lane() == 2)

        # --- crash → ✕ restart, with guard against mashing
        await ev("""(() => { const g = LongDrive.game; g.traffic.cars.push({ id: 7e9, type: 'sedan', color: 'red', lane: g.player.lane,
          lat: (g.player.lane - 1) * 3.6, len: 4.64, w: 1.84, z: g.dist + 14, prevZ: g.dist + 14, v: 5, threat: false, close: false, passed: false }); })()""")
        for _ in range(80):
            if await st() == 'gameOver': break
            await w(50)
        check('crash → game over', await st() == 'gameOver')
        check('game over shows "Press ✕ / A to restart"', await ev("getComputedStyle(document.querySelector('#scr-over .pad-hint')).display") == 'block')
        await press(CROSS, 40)
        check('✕ pressed immediately after the crash → ignored (anti-mash guard)', await st() == 'gameOver')
        await w(650); await press(CROSS)
        check('✕ after the guard → restarts', await st() == 'playing' and await ev('LongDrive.game.runTime') < 1)
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')

        # --- disconnect mid-run → pause, toast; reconnect
        await w(300)
        await ev('__padOn = false'); await w(150)
        check('disconnect mid-run → game pauses', await st() == 'paused')
        await w(350)  # the debug overlay refreshes 4×/s
        check('disconnect → toast + glyph hidden + overlay "none"', await ev("document.getElementById('hud-toast').textContent === 'Controller disconnected' && !document.getElementById('hud-pad').classList.contains('on')")
              and 'controller: none' in await ev("document.getElementById('debug').textContent"))
        check('after disconnect: touch still resumes (tap)', True)
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': 200, 'y': 400}]})
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await w(150)
        results[-1] = await st() == 'playing'; print(('PASS' if results[-1] else 'FAIL') + '   ↳ (resumed by tap)')
        await ev('__padOn = true'); await w(150)
        check('reconnect → detected again (no page reload)', await ev("LongDrive.pad.info.connected && document.getElementById('hud-toast').textContent.startsWith('Controller connected')"))
        await w(350)  # the debug overlay refreshes 4×/s
        dbg = await ev("document.getElementById('debug').textContent")
        check('debug overlay shows controller name, mapping and live state', 'Wireless Controller' in dbg and '[standard]' in dbg and 'lx' in dbg, dbg.split('\n')[[i for i, l in enumerate(dbg.split('\n')) if 'pad ' in l][0]] if 'pad ' in dbg else '')

        # ---------- Stage 2.4: Ghost on ✕ / A, stick direction, disconnect during Ghost ----------
        L1 = 4
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')
        gh = lambda: ev('[LongDrive.game.ghost.charges, LongDrive.game.ghost.active]')
        await ev('LongDrive.game.ghost.charges = 0'); await press(CROSS); await w(80)
        check('✕ / A with no Ghost charge → nothing (no pause, no restart either)', await gh() == [0, False] and await st() == 'playing')
        await ev('LongDrive.game.setGhostCapacity(3); LongDrive.game.ghost.charges = 3')  # grant charges (earning is tested in test_ghost.py)
        await ev(f'__set({CROSS}, true)'); await w(1200)
        c = await gh(); await ev(f'__set({CROSS}, false)'); await w(100)
        check('✕ / A held 1.2 s → exactly ONE Ghost activation (one charge)', c == [2, True], str(c))
        await press(CROSS); await w(80)
        check('✕ / A again while Ghost is active → nothing (not stacked)', await gh() == [2, True])
        await w(2300)
        await press(OPTIONS); await w(100)
        await press(CROSS); await w(150)
        check('✕ / A while paused → resumes the game, never a Ghost', await gh() == [2, False] and await st() == 'playing')
        await press(L1); await w(80)
        check('L1 / LB still works as a second Ghost button', await gh() == [1, True])
        await w(2300)
        # stick: up/down and diagonal drift never change lane
        l0 = await lane()
        for v in [(0, -1), (0, 1), (0.7, 0.7), (-0.7, -0.7), (0.55, -0.9)]:
            await ev(f'__pad.axes[0] = {v[0]}; __pad.axes[1] = {v[1]}'); await w(200)
            await ev('__pad.axes[0] = 0; __pad.axes[1] = 0'); await w(120)
        check('stick pushed up/down or diagonally (45°) → no lane change', await lane() == l0, f'lane {await lane()}')
        await ev(f'__pad.axes[0] = {-0.85 if l0 > 0 else 0.85}; __pad.axes[1] = 0.4'); await w(250)
        await ev('__pad.axes[0] = 0; __pad.axes[1] = 0'); await w(150)
        check('stick mostly sideways (with a little vertical) → one lane', await lane() == (l0 - 1 if l0 > 0 else l0 + 1), f'{l0} → {await lane()}')
        # disconnect during an active Ghost → pauses; Ghost time frozen; reconnect while ✕ held → absorbed
        await ev('LongDrive.game.ghost.charges = 2')
        await press(CROSS); await w(400)
        left0 = await ev('LongDrive.game.ghost.left')
        await ev('__padOn = false'); await w(150)
        check('disconnect during Ghost → game pauses', await st() == 'paused' and await ev('LongDrive.game.ghost.active'))
        await w(1000)
        check('while paused the Ghost timer is frozen', abs(await ev('LongDrive.game.ghost.left') - left0) < 0.15, f"{left0:.2f} → {await ev('LongDrive.game.ghost.left'):.2f}")
        await ev(f'__set({CROSS}, true); __padOn = true'); await w(250)
        check('reconnect while ✕ held → absorbed (still paused)', await st() == 'paused')
        await ev(f'__set({CROSS}, false)'); await w(80)
        await press(OPTIONS); await w(2300)
        ch = await ev('LongDrive.game.ghost.charges')
        check('OPTIONS resumes; no extra Ghost was used', ch == 1 and await st() == 'playing', f'charges {ch}, state {await st()}')
        await press(CROSS); await w(100)
        check('after release, ✕ / A works again', await gh() == [0, True])
        await w(2200)

        # ---------- menus without touching the screen ----------
        await press(OPTIONS); await w(150)
        await press(13); await w(80)   # D-pad ↓
        foc = lambda: ev("(document.querySelector('.pad-focus') || {}).id || (document.querySelector('.pad-focus') || {}).textContent || ''")
        check('pause: D-pad ↓ highlights Resume', await foc() == 'btn-resume', await foc())
        await press(13); await w(80)
        check('pause: D-pad ↓ again → Restart', await foc() == 'btn-restart-pause', await foc())
        await press(13); await w(80)
        check('pause: D-pad ↓ again → Sound', await foc() == 'btn-sound-pause', await foc())
        await press(CROSS); await w(250)
        check('✕ / A on "Sound" opens the sound panel', await ev("document.getElementById('scr-sound').classList.contains('on')"))
        await press(13); await w(80)
        check('settings panel: D-pad ↓ starts on the first control (Change name)', await ev("document.querySelector('.pad-focus') && document.querySelector('.pad-focus').id") == 'pl-change')
        for _ in range(12):
            if await ev("(document.querySelector('.pad-focus') || {}).id") == 'snd-fx': break
            await press(13); await w(70)
        check('sound panel: D-pad moves down onto the effects slider', await ev("document.querySelector('.pad-focus') && document.querySelector('.pad-focus').id") == 'snd-fx')
        v0 = await ev('LongDrive.audio.settings.fx')
        await press(LEFT); await w(120)
        check('sound panel: D-pad ← lowers the effects volume by 10%', abs(await ev('LongDrive.audio.settings.fx') - (v0 - 0.1)) < 1e-6, f"{v0} → {await ev('LongDrive.audio.settings.fx')}")
        await press(RIGHT); await w(80)
        await press(1); await w(200)   # ○ / B
        check('○ / B closes the sound panel (back to pause)', not await ev("document.getElementById('scr-sound').classList.contains('on')") and await st() == 'paused')
        await press(13); await w(60); await press(13); await w(60)
        check('pause: highlight Restart', await foc() == 'btn-restart-pause', await foc())
        await press(CROSS); await w(300)
        check('✕ / A on Restart → a new run starts (no Ghost used)', await st() == 'playing' and await ev('LongDrive.game.runTime') < 1 and await ev('LongDrive.game.ghost.used') == 0)
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')
        await press(OPTIONS); await w(120); await press(1); await w(150)
        check('○ / B on the pause screen resumes', await st() == 'playing')

        # ---------- several controllers: the one used is active ----------
        await ev("__others[0] = __mkPad('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', 'standard', 17, 4, 1)")
        await w(150)
        check('second pad connected: the first stays active', 'Wireless Controller (STANDARD' in await ev('LongDrive.pad.info.id') and await ev('LongDrive.pad.info.count') == 2)
        await ev('LongDrive.game.ghost.charges = 1')
        await ev("__others[0].buttons[0].pressed = true; __others[0].buttons[0].value = 1"); await w(120)
        await ev("__others[0].buttons[0].pressed = false; __others[0].buttons[0].value = 0"); await w(100)
        check('pressing A on the Xbox pad makes it the active controller (that press is absorbed)', 'Xbox' in await ev('LongDrive.pad.info.id') and await gh() == [1, False])
        await ev("__others[0].buttons[0].pressed = true; __others[0].buttons[0].value = 1"); await w(100)
        await ev("__others[0].buttons[0].pressed = false; __others[0].buttons[0].value = 0"); await w(100)
        check('Xbox A (button 0) → Ghost', await gh() == [0, True])
        await ev("__others[0].buttons[14].pressed = true; __others[0].buttons[14].value = 1"); await w(100)
        l1_ = await lane()
        await ev("__others[0].buttons[14].pressed = false; __others[0].buttons[14].value = 0"); await w(300)
        await ev("__others[0] = null"); await w(200)
        check('active (Xbox) pad unplugged while another is connected → pause, hand over to the other pad', await st() == 'paused' and 'Wireless Controller (STANDARD' in await ev('LongDrive.pad.info.id'))
        await press(OPTIONS); await w(2300)

        # ---------- non-standard pad (no "standard" mapping, D-pad as a hat axis) ----------
        await ev('__padOn = false'); await w(150); await press(OPTIONS)
        await ev("__others[1] = __mkPad('054c-09cc-Wireless Controller', '', 14, 10, 2); __others[1].axes[9] = 3.2857"); await w(250)
        check('non-standard pad detected (mapping reported as non-standard)', await ev('LongDrive.pad.info.mapping') == 'non-standard' and await ev('LongDrive.pad.info.connected'))
        if await st() == 'paused':
            await ev("__others[1].buttons[9].pressed = true"); await w(100); await ev("__others[1].buttons[9].pressed = false"); await w(200)
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')
        lA = await lane()
        hatv = '0.7143' if lA > 0 else '-0.4286'   # hat: left / right
        await ev(f"__others[1].axes[9] = {hatv}"); await w(120); await ev("__others[1].axes[9] = 3.2857"); await w(300)
        check('non-standard: D-pad reported as a hat axis changes lane', await st() == 'playing' and await lane() == (lA - 1 if lA > 0 else lA + 1), f'{lA} → {await lane()} state {await st()}')
        lB = await lane()
        await ev("__others[1].axes[0] = " + ('-0.9' if lB > 0 else '0.9')); await w(150); await ev("__others[1].axes[0] = 0"); await w(250)
        check('non-standard: left stick changes lane', await lane() == (lB - 1 if lB > 0 else lB + 1), f'{lB} → {await lane()}')
        await ev('LongDrive.game.ghost.charges = 1')
        await ev("__others[1].buttons[0].pressed = true"); await w(100); await ev("__others[1].buttons[0].pressed = false"); await w(100)
        check('non-standard: first face button (position 0) → Ghost', await ev('LongDrive.game.ghost.active'))
        await w(2200)
        await ev("__others[1] = null"); await w(200)
        await press(OPTIONS); await w(100)
        await ev('__padOn = true'); await w(200)
        if await st() == 'paused':
            await press(OPTIONS); await w(200)

        # ---------- battery: no pad → the pads list is checked ~1×/s, not 60×/s ----------
        await ev('__padOn = false'); await w(200)
        if await st() == 'paused': await page.keyboard.press('Escape')
        n0 = await ev('__getCalls'); await w(2000); n1 = await ev('__getCalls')
        check('no controller connected: getGamepads() checked about once a second (battery)', n1 - n0 <= 4, f'{n1 - n0} calls in 2 s')
        await ev('__padOn = true'); await w(1300)
        check('…and a controller plugged in later is still found within ~1 s', await ev('LongDrive.pad.info.connected'))
        if await st() == 'paused': await press(OPTIONS); await w(200)
        await page.screenshot(path=OUT + '/pad-toast.png')
        check('no JavaScript errors', not errors, '; '.join(errors))

        # --- browser without Gamepad API: game unaffected
        ctx2 = await b.new_context(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True); await ctx2.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        p2 = await ctx2.new_page(); e2 = []
        p2.on('pageerror', lambda e: e2.append(str(e)))
        await p2.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        await p2.add_init_script("Object.defineProperty(Navigator.prototype, 'getGamepads', { value: undefined, configurable: true })")
        await p2.goto(BASE); await p2.wait_for_timeout(1800)
        await p2.keyboard.press('Space'); await p2.wait_for_timeout(300)
        check('browser with no Gamepad API: game runs normally, overlay says not supported',
              not e2 and await p2.evaluate("LongDrive.state.current") == 'playing' and 'not supported' in await p2.evaluate("document.getElementById('debug').textContent"), '; '.join(e2))
        await b.close()
    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed  (SIMULATED controllers — not a physical DualShock 4 / DualSense / Xbox pad)')
    sys.exit(1 if bad else 0)

asyncio.run(main())
