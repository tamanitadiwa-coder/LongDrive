# Browser tests: PHASE ability, PHASE progression, TAMANY.TECH opening.
# Controller input is SIMULATED (fake standard gamepad), not a physical DualShock 4.
import asyncio, json, sys
from playwright.async_api import async_playwright
import os, sys as _sys; _sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import ROOT, OUT, LAUNCH, BASE as _BASE

BASE = _BASE
SEEN = "sessionStorage.setItem('longdrive.splashSeen','1')"
results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

FAKE_PAD = """(() => {
  const mk = () => ({ pressed: false, value: 0, touched: false });
  window.__pad = { id: 'Wireless Controller (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard',
                   axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, mk), timestamp: 0 };
  window.__padOn = true;
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [window.__padOn ? window.__pad : null, null, null, null] });
  window.__set = (i, on) => { __pad.buttons[i].pressed = on; __pad.buttons[i].value = on ? 1 : 0; };
})()"""

CRASH_CAR = """(() => { const g = LongDrive.game; g.traffic.cars.push({ id: Math.random(), type: 'sedan', color: 'red', lane: g.player.lane,
  lat: (g.player.lane - 1) * 3.6, len: 4.64, w: 1.84, z: g.dist + 14, prevZ: g.dist + 14, v: 5, threat: false, close: false, passed: false }); })()"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)

        # ================= Opening sequence =================
        ctx = await b.new_context(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
        page = await ctx.new_page(); ev = page.evaluate
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(400)
        txt = await ev("document.getElementById('splash') ? document.getElementById('splash').innerText : ''")
        check('opening: fresh launch shows POWERED BY TAMANY.TECH', 'POWERED BY' in txt and 'TAMANY.TECH' in txt, txt.replace('\n', ' | '))
        await page.keyboard.press('Space'); await page.wait_for_timeout(100)
        check('opening: keys pressed during the opening do not start a run behind it', await ev("LongDrive.state.current") in ('boot', 'ready'))
        await page.wait_for_timeout(1700)
        check('opening: LongDrive title shown', await ev("getComputedStyle(document.querySelector('.sp-title')).opacity") > '0.5')
        for _ in range(40):
            if not await ev("!!document.getElementById('splash')"): break
            await page.wait_for_timeout(100)
        t_end = await ev('performance.now()')
        check('opening: ends by itself (no tap needed) → start screen', not await ev("!!document.getElementById('splash')") and await ev("document.getElementById('scr-start').classList.contains('on')"), f'gone by {t_end/1000:.1f} s')
        check('opening: short (under 3.5 s)', t_end < 3500, f'{t_end:.0f} ms')
        await page.reload(); await page.wait_for_timeout(50)
        quick = await ev("document.documentElement.classList.contains('splash-quick')")
        await page.wait_for_timeout(900)
        check('opening: same session → skipped (no brand sequence, menu almost at once)', quick and not await ev("!!document.getElementById('splash')"))
        await ctx.close()
        ctx = await b.new_context(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(700)
        cdp = await ctx.new_cdp_session(page)
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': 200, 'y': 400}]})
        await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        await page.wait_for_timeout(700)
        check('opening: a tap skips it as soon as the game is ready', not await ev("!!document.getElementById('splash')") and await ev("LongDrive.state.current") == 'ready',
              'the skip tap did not start a run' if await ev("LongDrive.state.current") == 'ready' else await ev("LongDrive.state.current"))
        await ctx.close()

        await b.close()
    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed')
    sys.exit(1 if bad else 0)

asyncio.run(main())
