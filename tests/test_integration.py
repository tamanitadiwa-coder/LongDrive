# Stage 2.1 integration checks (Chrome; emulated iPhone viewports; SIMULATED controller).
#  • HUD layout on several iPhone sizes, incl. simulated safe-area insets: nothing overlaps,
#    nothing off-screen, the Ghost button never covers the player car.
#  • Controller + touch used together: no double actions, no conflicts.
#  • Everything at once: real traffic, Ghost earned/used, combo, pause, controller.
#  • Drawing cost under heavy late-run traffic (headless — indicative only).
import asyncio, os, sys
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import LAUNCH, BASE, OUT

SEEN = "window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'"
FAKE_PAD = """(() => {
  const mk = () => ({ pressed: false, value: 0, touched: false });
  window.__pad = { id: 'Wireless Controller (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard',
                   axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, mk), timestamp: 0 };
  window.__padOn = true;
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [window.__padOn ? window.__pad : null, null, null, null] });
  window.__set = (i, on) => { __pad.buttons[i].pressed = on; __pad.buttons[i].value = on ? 1 : 0; };
})()"""
# Simulate notch / home-indicator safe areas (Chrome can't emulate env() insets directly).
SAFE = """(() => { const s = document.createElement('style'); s.textContent =
  ':root{--safe-top:59px!important;--safe-bottom:34px!important}'; document.documentElement.appendChild(s); })()"""

results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

BOXES = """(() => {
  const ids = ['hud-pause', 'hud-score', 'hud-combo', 'hud-ghost-wrap', 'hud-hint', 'hud-pad'];
  const r = {};
  for (const id of ids) { const e = document.getElementById(id); if (!e) continue;
    if (parseFloat(getComputedStyle(e).opacity) < 0.05) continue;   // only what is actually visible
    const b = e.getBoundingClientRect(); r[id] = [b.left, b.top, b.right, b.bottom]; }
  const g = LongDrive.game, v = g.view, P = 1.74, L = 4.56;
  const x0 = v.x(g.player.lat - P / 2 - 0.15, 0), x1 = v.x(g.player.lat + P / 2 + 0.15, 0);
  r.car = [x0, v.y(L / 2), x1, v.y(-L / 2)];
  r.vw = [innerWidth, innerHeight];
  return r; })()"""

def overlap(a, b):
    return not (a[2] <= b[0] or b[2] <= a[0] or a[3] <= b[1] or b[3] <= a[1])

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)

        # ---------- layout on iPhone sizes ----------
        for name, w, h, safe in [('iPhone 15', 393, 852, True), ('iPhone 15 Pro Max', 430, 932, True), ('iPhone SE', 375, 667, False), ('iPhone 15 (no insets)', 393, 852, False)]:
            ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=3, is_mobile=True, has_touch=True); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
            page = await ctx.new_page(); ev = page.evaluate
            await page.add_init_script(SEEN); await page.add_init_script(FAKE_PAD)
            await page.goto(BASE + '?debug=1&seed=2'); await page.wait_for_timeout(1500)
            if safe: await ev(SAFE)
            await ev("document.getElementById('debug').style.display='none'")
            await page.wait_for_timeout(700)
            r0 = await ev(BOXES); vw0, vh0 = r0.pop('vw'); r0.pop('car')
            clash0 = [(a, c) for i, a in enumerate(r0) for c in list(r0)[i + 1:] if overlap(r0[a], r0[c])]
            check(f'{name}: start screen elements do not overlap', not clash0, str(clash0))
            await page.keyboard.press('Space'); await page.wait_for_timeout(300)
            await ev('LongDrive.game.trafficEnabled=false; LongDrive.game.traffic.cars.length=0; LongDrive.game.scoring.combo=3; LongDrive.game.scoring.comboTimer=3')
            await page.wait_for_timeout(900)  # let fades finish
            r = await ev(BOXES)
            vw, vh = r.pop('vw')
            car = r.pop('car')
            hud = {k: v for k, v in r.items() if v[2] - v[0] > 0}
            offscreen = [k for k, v in hud.items() if v[0] < -1 or v[1] < -1 or v[2] > vw + 1 or v[3] > vh + 1]
            clashes = [(a, c) for i, a in enumerate(hud) for c in list(hud)[i + 1:] if overlap(hud[a], hud[c])]
            check(f'{name}: HUD on-screen, no overlapping elements', not offscreen and not clashes, f'off {offscreen} clash {clashes}')
            for lane in (0, 2):
                await page.keyboard.press('ArrowLeft' if lane == 0 else 'ArrowRight'); await page.wait_for_timeout(300)
                await page.keyboard.press('ArrowLeft' if lane == 0 else 'ArrowRight'); await page.wait_for_timeout(300)
                car = (await ev(BOXES))['car']
                check(f'{name}: Ghost button never covers the car (lane {lane})', not overlap(car, hud['hud-ghost-wrap']), f'car {[round(x) for x in car]} ghost {[round(x) for x in hud["hud-ghost-wrap"]]}')
            if safe:
                top = min(hud['hud-pause'][1], hud['hud-score'][1]); bot = hud['hud-ghost-wrap'][3]
                check(f'{name}: HUD clears the Dynamic Island and home indicator', top >= 59 and bot <= vh - 34, f'top {top:.0f} bottom {bot:.0f}')
            await page.screenshot(path=os.path.join(OUT, f'layout-{w}x{h}.png'))
            await ctx.close()

        # ---------- controller + touch together ----------
        ctx = await b.new_context(viewport={'width': 393, 'height': 852}, device_scale_factor=3, is_mobile=True, has_touch=True); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        page = await ctx.new_page(); ev = page.evaluate
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.add_init_script(SEEN); await page.add_init_script(FAKE_PAD)
        await page.goto(BASE + '?debug=1&seed=5'); await page.wait_for_timeout(1500)
        cdp = await ctx.new_cdp_session(page)
        async def tap(x, y):
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        async def swipe(dx):
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': 200, 'y': 500}]})
            for k in (1, 2): await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': 200 + dx * k / 2, 'y': 501}]})
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        # wake the pad first (a button held at connection is ignored by design)
        await page.wait_for_timeout(100)
        await ev('__set(0, true)'); await tap(200, 400); await page.wait_for_timeout(60); await ev('__set(0, false)')
        await page.wait_for_timeout(200)
        runs = await ev('LongDrive.state.current')
        check('✕ and a tap at the same moment start ONE run', runs == 'playing' and await ev('LongDrive.game.runTime') < 1.0, f"{runs} t={await ev('LongDrive.game.runTime')}")
        await ev('LongDrive.game.trafficEnabled=false; LongDrive.game.traffic.cars.length=0')
        lane = lambda: ev('LongDrive.game.player.lane')
        await ev('__set(14, true)'); await swipe(40); await page.wait_for_timeout(400); await ev('__set(14, false)')
        check('D-pad ← and a swipe → together: both applied once each, in order (net zero)', await lane() == 1, f'lane {await lane()}')
        await ev('__pad.axes[0] = 0.95'); await page.wait_for_timeout(250)
        await swipe(-40); await page.wait_for_timeout(300); await ev('__pad.axes[0] = 0'); await page.wait_for_timeout(200)
        check('stick held right + swipe left: one lane each, no repeats from the held stick', await lane() == 1, f'lane {await lane()}')
        await ev('LongDrive.game.setGhostCapacity(3); LongDrive.game.ghost.charges = 3')
        bx = await page.locator('#hud-ghost').bounding_box()
        await ev('__set(4, true)'); await tap(bx['x'] + 34, bx['y'] + 34); await page.keyboard.press('ShiftLeft')
        await page.wait_for_timeout(100); await ev('__set(4, false)')
        check('L1 + Ghost button + Shift at once → ONE activation, one charge', await ev('[LongDrive.game.ghost.charges, LongDrive.game.ghost.active]') == [2, True])
        await page.wait_for_timeout(2300)
        await ev('__set(9, true)'); bxp = await page.locator('#hud-pause').bounding_box(); await tap(bxp['x'] + 20, bxp['y'] + 20)
        await page.wait_for_timeout(100); await ev('__set(9, false)'); await page.wait_for_timeout(100)
        check('OPTIONS + pause button at once → paused (not toggled back)', await ev('LongDrive.state.current') == 'paused', await ev('LongDrive.state.current'))
        await tap(200, 400); await page.wait_for_timeout(150)
        check('tap resumes while a controller is connected', await ev('LongDrive.state.current') == 'playing')

        # ---------- everything at once: real spawning traffic + Ghost + combo ----------
        await ev('LongDrive.game.trafficEnabled = true')
        await ev('LongDrive.game.ghost.charges = 1')
        crashed_through = 0
        for _ in range(3):  # use Ghost repeatedly through live traffic; must never crash while active
            await ev('LongDrive.game.ghost.charges = Math.max(1, LongDrive.game.ghost.charges); LongDrive.game.ghost.relock = 0')
            await page.keyboard.press('ShiftLeft')
            for _ in range(30):
                if not await ev('LongDrive.game.ghost.active'): break
                if await ev('LongDrive.game.mode') != 'run': crashed_through += 1; break
                await page.wait_for_timeout(60)
            await page.wait_for_timeout(300)
            if await ev('LongDrive.state.current') != 'playing': break
        check('live traffic: no crash ever registered while Ghost was active', crashed_through == 0)
        check('no JavaScript errors (controller + touch session)', not errs, '; '.join(errs))
        await ctx.close()

        # ---------- drawing cost with heavy late-run traffic ----------
        ctx = await b.new_context(viewport={'width': 393, 'height': 852}, device_scale_factor=3, is_mobile=True, has_touch=True); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        page = await ctx.new_page(); ev = page.evaluate
        await page.add_init_script(SEEN)
        await page.goto(BASE + '?debug=1&seed=8'); await page.wait_for_timeout(1500)
        await page.keyboard.press('Space'); await page.wait_for_timeout(200)
        # jump to late-run difficulty and keep the run alive with permanent immunity for measurement only
        await ev("""(() => { const g = LongDrive.game; g.runTime = 240; g.setGhostCapacity(3);
           setInterval(() => { g.ghost.active = true; g.ghost.left = 1; }, 50); })()""")
        await page.wait_for_timeout(6000)
        s = await ev('[LongDrive.loop.stats.fps, LongDrive.loop.stats.workMs, LongDrive.loop.stats.worstFrameMs, LongDrive.game.traffic.cars.length, LongDrive.renderer.view.dpr, Math.round(LongDrive.game.speed*3.6)]')
        print(f'      heavy traffic (headless, software rendering — indicative only): {s[3]} cars on road at {s[5]} km/h, work {s[1]:.2f} ms/frame, fps {s[0]}, dpr {s[4]}')
        check('heavy traffic: our per-frame work stays far below the 16.7 ms frame budget (headless)', s[1] < 6 and s[3] >= 6, f'{s[1]:.2f} ms with {s[3]} cars')
        await page.screenshot(path=os.path.join(OUT, 'heavy-traffic.png'))
        await b.close()
    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed  (Chrome; emulated iPhone viewports; SIMULATED controller)')
    sys.exit(1 if bad else 0)

asyncio.run(main())
