# SIMULATED controller tests: a fake standard-mapping gamepad replaces
# navigator.getGamepads(). This exercises LongDrive's controller logic,
# not a physical DualShock 4 or Safari's Gamepad implementation.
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
  window.__padOn = false;
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [window.__padOn ? window.__pad : null, null, null, null] });
  window.__set = (i, on) => { __pad.buttons[i].pressed = on; __pad.buttons[i].value = on ? 1 : 0; __pad.timestamp++; };
  window.__stick = (x) => { __pad.axes[0] = x; __pad.timestamp++; };
})()"""

CROSS, OPTIONS, LEFT, RIGHT = 0, 9, 14, 15

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)
        ctx = await b.new_context(viewport={'width': 393, 'height': 852}, device_scale_factor=3, is_mobile=True, has_touch=True)
        page = await ctx.new_page(); ev = page.evaluate
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        await page.add_init_script(FAKE)
        await page.add_init_script("sessionStorage.setItem('longdrive.splashSeen','1')")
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
        check('connect: detected, toast + glyph shown', await ev("LongDrive.pad.info.connected && document.getElementById('hud-toast').textContent === 'Controller connected' && document.getElementById('hud-pad').classList.contains('on')"))
        check('connect: prompts switch to controller wording', await ev("document.getElementById('start-cta').textContent") == 'Tap or press ✕')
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
        check('game over shows "Press ✕ to restart"', await ev("getComputedStyle(document.querySelector('#scr-over .pad-hint')).display") == 'block')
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
        check('reconnect → detected again', await ev("LongDrive.pad.info.connected && document.getElementById('hud-toast').textContent === 'Controller connected'"))
        await w(350)  # the debug overlay refreshes 4×/s
        dbg = await ev("document.getElementById('debug').textContent")
        check('debug overlay shows controller name, mapping and live state', 'Wireless Controller' in dbg and '[standard]' in dbg and 'lx' in dbg, dbg.split('\n')[[i for i, l in enumerate(dbg.split('\n')) if 'pad ' in l][0]] if 'pad ' in dbg else '')

        # ---------- Stage 2.1 Phase 3: Ghost on L1, stick direction, disconnect during Ghost ----------
        L1 = 4
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')
        gh = lambda: ev('[LongDrive.game.ghost.charges, LongDrive.game.ghost.active]')
        await ev('LongDrive.game.ghost.charges = 0'); await press(L1); await w(80)
        check('L1 with no Ghost charge → nothing', await gh() == [0, False])
        await ev('LongDrive.game.setGhostCapacity(3); LongDrive.game.ghost.charges = 3')  # grant charges (earning is tested in test_ghost.py)
        await ev(f'__set({L1}, true)'); await w(1200)
        c = await gh(); await ev(f'__set({L1}, false)'); await w(100)
        check('L1 held 1.2 s → exactly ONE Ghost activation (one charge)', c == [2, True], str(c))
        await w(2300)
        await press(OPTIONS); await w(100)
        await press(L1); await w(100)
        check('L1 while paused → nothing', await gh() == [2, False] and await st() == 'paused')
        await press(OPTIONS); await w(200)
        # stick: up/down and diagonal drift never change lane
        l0 = await lane()
        for v in [(0, -1), (0, 1), (0.7, 0.7), (-0.7, -0.7), (0.55, -0.9)]:
            await ev(f'__pad.axes[0] = {v[0]}; __pad.axes[1] = {v[1]}'); await w(200)
            await ev('__pad.axes[0] = 0; __pad.axes[1] = 0'); await w(120)
        check('stick pushed up/down or diagonally (45°) → no lane change', await lane() == l0, f'lane {await lane()}')
        await ev(f'__pad.axes[0] = {-0.85 if l0 > 0 else 0.85}; __pad.axes[1] = 0.4'); await w(250)
        await ev('__pad.axes[0] = 0; __pad.axes[1] = 0'); await w(150)
        check('stick mostly sideways (with a little vertical) → one lane', await lane() == (l0 - 1 if l0 > 0 else l0 + 1), f'{l0} → {await lane()}')
        # disconnect during an active Ghost → pauses; Ghost time frozen; reconnect while L1 held → no activation
        await press(L1); await w(400)
        left0 = await ev('LongDrive.game.ghost.left')
        await ev('__padOn = false'); await w(150)
        check('disconnect during Ghost → game pauses', await st() == 'paused' and await ev('LongDrive.game.ghost.active'))
        await w(1000)
        check('while paused the Ghost timer is frozen', abs(await ev('LongDrive.game.ghost.left') - left0) < 0.15, f"{left0:.2f} → {await ev('LongDrive.game.ghost.left'):.2f}")
        await ev(f'__set({L1}, true); __padOn = true'); await w(200)
        await press(CROSS); await w(150)
        await w(2200)
        ch = await ev('LongDrive.game.ghost.charges')
        await ev(f'__set({L1}, false)'); await w(100)
        check('reconnect while L1 held → absorbed (no extra Ghost)', ch == 1 and await st() == 'playing', f'charges {ch}, state {await st()}')
        await press(L1); await w(100)
        check('after release, L1 works again', await gh() == [0, True])
        await w(2200)
        await page.screenshot(path=OUT + '/pad-toast.png')
        check('no JavaScript errors', not errors, '; '.join(errors))

        # --- browser without Gamepad API: game unaffected
        ctx2 = await b.new_context(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
        p2 = await ctx2.new_page(); e2 = []
        p2.on('pageerror', lambda e: e2.append(str(e)))
        await p2.add_init_script("sessionStorage.setItem('longdrive.splashSeen','1')")
        await p2.add_init_script("Object.defineProperty(Navigator.prototype, 'getGamepads', { value: undefined, configurable: true })")
        await p2.goto(BASE); await p2.wait_for_timeout(1800)
        await p2.keyboard.press('Space'); await p2.wait_for_timeout(300)
        check('browser with no Gamepad API: game runs normally, overlay says not supported',
              not e2 and await p2.evaluate("LongDrive.state.current") == 'playing' and 'not supported' in await p2.evaluate("document.getElementById('debug').textContent"), '; '.join(e2))
        await b.close()
    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed  (SIMULATED controller — not a physical DualShock 4)')
    sys.exit(1 if bad else 0)

asyncio.run(main())
