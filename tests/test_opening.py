# Browser tests: TAMANY.TECH opening — plays on EVERY launch, once per launch.
#
# What "launch" means here (browser simulation, Chromium/Playwright):
#   * a fresh page load, a reload, a new browser profile session reopened
#     from disk (persistent context = closing and reopening the browser),
#   * an offline launch served by the service worker.
# Real iPhone / Home Screen behaviour is NOT tested here (no device).
import asyncio, json, os, shutil, sys, tempfile
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import OUT, LAUNCH, BASE

results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

MOBILE = dict(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True, device_scale_factor=2)

# Effective opacity of an element = product of its own and its ancestors' opacity.
PROBE = """() => {
  const eff = (sel) => { let el = document.querySelector(sel); if (!el) return -1; let o = 1;
    while (el && el !== document.documentElement) { o *= parseFloat(getComputedStyle(el).opacity); el = el.parentElement; } return o; };
  const sp = document.getElementById('splash');
  const loadAnim = document.getAnimations().some(a => a.animationName === 'sp-load' && a.playState === 'running');
  return { t: performance.now(), present: !!sp, name: eff('.sp-name'), powered: eff('.sp-powered'),
           title: eff('.sp-title'), load: eff('.sp-load'), loadAnim,
           start: !!document.getElementById('scr-start') && document.getElementById('scr-start').classList.contains('on'),
           state: window.LongDrive ? LongDrive.state.current : null };
}"""

async def watch_opening(page, url, label, max_ms=7000):
    """Load url and sample the opening every ~40 ms until it is gone."""
    await page.goto(url, wait_until='commit')
    samples = []
    while True:
        try:
            s = await page.evaluate(PROBE)
        except Exception:
            await page.wait_for_timeout(20); continue
        if not samples and not s['present']:   # still the previous document / not parsed yet
            if s['t'] > max_ms: break
            await page.wait_for_timeout(10); continue
        samples.append(s)
        if (not s['present'] and s['start']) or s['t'] > max_ms: break
        await page.wait_for_timeout(40)
    on = [s for s in samples if s['present']]
    if not samples: check(f'{label}: opening appeared', False); return False, None, []
    first = samples[0]
    black = first['present'] and first['t'] < 330 and max(first['name'], first['powered'], first['title']) < 0.05
    alone = [s['t'] for s in on if s['name'] > 0.9 and s['powered'] < 0.05]
    both = [s['t'] for s in on if s['name'] > 0.9 and s['powered'] > 0.9]
    title = [s['t'] for s in on if s['title'] > 0.9 and s['name'] < 0.05 and s['load'] > 0.9]
    loader = any(s['loadAnim'] for s in on if s['title'] > 0.9)
    end = next((s['t'] for s in samples if not s['present']), None)
    order = bool(alone and both and title) and alone[0] < both[0] < title[0]
    ok = black and order and loader and end is not None and samples[-1]['start']
    detail = (f"black@{first['t']:.0f}ms={black} · TAMANY.TECH alone@{alone[0]:.0f} · POWERED BY@{both[0]:.0f} · "
              f"title+loader@{title[0]:.0f} · menu@{end:.0f}ms") if (alone and both and title and end) else \
             f"black={black} alone={bool(alone)} both={bool(both)} title={bool(title)} loader={loader} end={end}"
    check(f'{label}: full opening plays (black → TAMANY.TECH → POWERED BY → LongDrive + loader → menu)', ok, detail)
    return ok, end, samples

CRASH_CAR = """(() => { const g = LongDrive.game; g.traffic.cars.push({ id: Math.random(), type: 'sedan', color: 'red', lane: g.player.lane,
  lat: (g.player.lane - 1) * 3.6, len: 4.64, w: 1.84, z: g.dist + 14, prevZ: g.dist + 14, v: 5, threat: false, close: false, passed: false }); })()"""

async def play_one_run(page, secs=2.5):
    await page.keyboard.press('Space'); await page.wait_for_timeout(int(secs * 1000))
    await page.evaluate(CRASH_CAR)
    for _ in range(40):
        if await page.evaluate('LongDrive.state.current') == 'gameOver': break
        await page.wait_for_timeout(100)
    await page.wait_for_timeout(900)

SAVE = "localStorage.getItem('longdrive.save')"

async def main():
    tmp = tempfile.mkdtemp(prefix='ld-open-')
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)

        # ---------- 1. Fresh launch: order, timing, input lock, screenshots ----------
        ctx = await b.new_context(**MOBILE); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'"); page = await ctx.new_page(); ev = page.evaluate
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        ok, end, _ = await watch_opening(page, BASE + '?debug=1', 'fresh launch')
        check('fresh launch: fast — menu within 4.8 s of opening the page', end is not None and end < 4800, f'{end:.0f} ms' if end else '')
        check('fresh launch: no page errors', not errs, '; '.join(errs))

        # screenshots of the sequence, by time since navigation
        # frame 1: freeze the opening's animations the moment it appears (a
        # screenshot takes ~0.3 s to capture, longer than the black phase)
        await page.goto(BASE, wait_until='commit')
        while not await ev("!!document.getElementById('splash')"): await page.wait_for_timeout(5)
        t_black = await ev("(() => { document.getAnimations().forEach(a => a.pause()); return performance.now(); })()")
        await page.screenshot(path=os.path.join(OUT, 'opening-1-black.png'))
        await page.goto(BASE, wait_until='commit')
        while not await ev("!!document.getElementById('splash')"): await page.wait_for_timeout(5)
        for ms, name in ((850, '2-tamany'), (1800, '3-powered-by'), (3150, '4-title-loader'), (4700, '5-menu')):
            while await ev('performance.now()') < ms: await page.wait_for_timeout(15)
            await page.screenshot(path=os.path.join(OUT, f'opening-{name}.png'))

        # input during the opening: keys and early taps do nothing behind it
        await page.goto(BASE + '?debug=1', wait_until='commit'); await page.wait_for_timeout(300)
        for k in ('Space', 'Enter', 'Escape', 'ArrowLeft'): await page.keyboard.press(k)
        cdp = await ctx.new_cdp_session(page)
        async def tap():
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': 200, 'y': 420}]})
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        await page.wait_for_timeout(300); await tap(); await page.wait_for_timeout(250)
        check('opening: keys + an early tap (before the brand has shown) neither skip it nor start a run',
              await ev("!!document.getElementById('splash') && !document.getElementById('splash').classList.contains('done')")
              and await ev('LongDrive.state.current') in ('boot', 'ready'))
        while await ev('performance.now()') < 1900: await page.wait_for_timeout(20)
        await tap(); await page.wait_for_timeout(900)
        check('opening: a tap after POWERED BY TAMANY.TECH has shown skips to the menu (and does not start a run)',
              not await ev("!!document.getElementById('splash')") and await ev('LongDrive.state.current') == 'ready',
              f"menu at {await ev('performance.now()'):.0f} ms")

        # ---------- 2. Once per launch: never replays inside a session ----------
        await page.goto(BASE + '?debug=1');
        for _ in range(80):
            if not await ev("!!document.getElementById('splash')"): break
            await page.wait_for_timeout(100)
        await ev("""window.__splashBack = 0; new MutationObserver(() => { if (document.getElementById('splash')) window.__splashBack++; })
                   .observe(document.documentElement, { childList: true, subtree: true });""")
        await play_one_run(page)
        await page.keyboard.press('Space'); await page.wait_for_timeout(700)   # restart
        restarted = await ev('LongDrive.state.current') == 'playing'
        await page.keyboard.press('Escape'); await page.wait_for_timeout(300)  # pause
        paused = await ev('LongDrive.state.current') == 'paused'
        await page.keyboard.press('Escape'); await page.wait_for_timeout(300)  # resume
        # background → foreground (same page, like switching apps and back)
        await ev("""Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                   Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
                   document.dispatchEvent(new Event('visibilitychange'));""")
        bg_paused = await ev('LongDrive.state.current') == 'paused'
        await page.wait_for_timeout(400)
        await ev("""Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
                   Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
                   document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus'));""")
        await page.wait_for_timeout(400)
        await page.keyboard.press('Escape'); await page.wait_for_timeout(300)
        await page.evaluate(CRASH_CAR); await page.wait_for_timeout(1500)
        back = await ev('window.__splashBack')
        check('same session: restart, pause/resume, background/foreground, game over → opening never replays',
              restarted and paused and bg_paused and back == 0 and not await ev("!!document.getElementById('splash')"),
              f'restart={restarted} pause={paused} bg-pause={bg_paused} splash re-inserted {back}×')
        check('the opening never writes to storage', await ev("""(() => { const ks = [...Object.keys(localStorage), ...Object.keys(sessionStorage)];
              return !ks.some(k => /splash/i.test(k)); })()"""), await ev('JSON.stringify([...Object.keys(localStorage), ...Object.keys(sessionStorage)])'))

        # reload in the same tab = a new launch → plays again
        await watch_opening(page, BASE + '?debug=1', 'reload (same tab)')
        # an old v0.2.7 'seen' flag in sessionStorage must NOT skip it any more
        await ev("sessionStorage.setItem('longdrive.splashSeen', '1')")
        await watch_opening(page, BASE + '?debug=1', 'legacy sessionStorage "splashSeen" flag present')
        await ctx.close()

        # ---------- 3. Close and reopen the browser with saved progress ----------
        prof = os.path.join(tmp, 'profile')
        ctx = await p.chromium.launch_persistent_context(prof, **LAUNCH, **MOBILE); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'"); page = ctx.pages[0] if ctx.pages else await ctx.new_page()
        await watch_opening(page, BASE + '?debug=1', 'first launch (new profile)')
        await play_one_run(page)
        before = json.loads(await page.evaluate(SAVE) or '{}')
        has_progress = before.get('best', 0) > 0
        check('saved progress exists before closing the browser', has_progress, f"best={before.get('best')} runs={before.get('stats', {}).get('runs')}")
        await ctx.close()
        for i in (1, 2):
            ctx = await p.chromium.launch_persistent_context(prof, **LAUNCH, **MOBILE); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'"); page = ctx.pages[0] if ctx.pages else await ctx.new_page()
            await watch_opening(page, BASE + '?debug=1', f'reopened browser #{i} with saved progress')
            after = json.loads(await page.evaluate(SAVE) or '{}')
            check(f'reopened browser #{i}: saved progress intact after the opening', after == before,
                  f"best {before.get('best')} → {after.get('best')}")
            check(f'reopened browser #{i}: menu shows the saved best', str(before.get('best')) in (await page.evaluate("document.getElementById('ui').innerText")).replace(',', '').replace(' ', ''))
            await ctx.close()

        # ---------- 4. Offline launch through the service worker ----------
        prof2 = os.path.join(tmp, 'profile-sw')
        URL = BASE + '?sw=1&debug=1'   # the service worker is opt-in on localhost
        ctx = await p.chromium.launch_persistent_context(prof2, **LAUNCH, **MOBILE); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'"); page = ctx.pages[0] if ctx.pages else await ctx.new_page()
        await watch_opening(page, URL, 'online launch (installs offline copy)')
        await page.evaluate("navigator.serviceWorker.ready")
        for _ in range(50):
            if await page.evaluate("caches.keys().then(k => k.some(n => n.startsWith('longdrive-v')))"): break
            await page.wait_for_timeout(200)
        await play_one_run(page)
        before = json.loads(await page.evaluate(SAVE) or '{}')
        await ctx.close()
        for i in (1, 2):
            ctx = await p.chromium.launch_persistent_context(prof2, **LAUNCH, **MOBILE); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'"); await ctx.set_offline(True)
            page = ctx.pages[0] if ctx.pages else await ctx.new_page()
            errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
            ok, end, _ = await watch_opening(page, URL, f'OFFLINE launch #{i} (browser reopened, no network)')
            ver = await page.evaluate('window.__LONGDRIVE_BOOTED__')
            ctrl = await page.evaluate('!!navigator.serviceWorker.controller')
            online = await page.evaluate('navigator.onLine')
            after = json.loads(await page.evaluate(SAVE) or '{}')
            check(f'OFFLINE launch #{i}: served by the service worker, game boots, progress intact',
                  ctrl and not online and ver and after == before and not errs,
                  f'sw-controlled={ctrl} onLine={online} version={ver} best={after.get("best")} menu@{end and round(end)}ms')
            if i == 1: await page.screenshot(path=os.path.join(OUT, 'opening-offline-menu.png'))
            await ctx.close()

        await b.close()
    shutil.rmtree(tmp, ignore_errors=True)
    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed')
    sys.exit(1 if bad else 0)

asyncio.run(main())
