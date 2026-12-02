# Browser tests: final polish — map stability (menus, restart, resize),
# graceful recovery when game files fail to load, the real car sounds,
# and no developer UI in the public game. Chrome with emulated phones;
# not Safari on a physical iPhone.
import asyncio, os, sys
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import OUT, LAUNCH, BASE

results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

INIT = "window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Polish'"
V = dict(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
FINITE = """(() => { const g = LongDrive.game; return [g.dist, g.speed, g.player.lat, g.view.W, g.view.H].every(Number.isFinite); })()"""
CRASH = """(() => { const g = LongDrive.game; g.trafficEnabled = false; g.traffic.cars.length = 0; const l = g.player.lane; const r = g.assets.vehicles.sedan.body;
  g.traffic.cars.push({ id: Math.random(), type: 'sedan', color: 'red', lane: l, lat: (l - 1) * 3.6, len: r.l, w: r.w, z: g.dist + 12, prevZ: g.dist + 12, v: 1, threat: false, close: false, passed: false }); })()"""


async def wait_state(ev, name, ms=4000):
    for _ in range(ms // 50):
        if await ev('LongDrive.state.current') == name: return True
        await asyncio.sleep(0.05)
    return False


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)

        # ================= map: Play / pause / menu / restart / resize =================
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT)
        page = await ctx.new_page(); ev = page.evaluate
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(BASE + '?debug=1&seed=11'); await page.wait_for_timeout(2200)
        d_menu = await ev('LongDrive.game.dist'); o_menu = await ev('LongDrive.game.env.objectCount')
        await page.click('#menu-play'); await wait_state(ev, 'playing')
        d_play = await ev('LongDrive.game.runStartDist')
        check('Play: the road carries on from the start screen (no jump back to 0, scenery kept)',
              d_play >= d_menu and d_play > 0 and await ev('LongDrive.game.env.objectCount') >= o_menu * 0.8, f'menu {d_menu:.1f} m → run starts at {d_play:.1f} m')
        await page.wait_for_timeout(1500)
        d1 = await ev('LongDrive.game.dist')
        # rotate / resize the phone mid-run, several sizes
        sizes = [(852, 393), (430, 932), (360, 640), (393, 852)]
        ok_sizes = []
        for w, h in sizes:
            await page.set_viewport_size({'width': w, 'height': h}); await page.wait_for_timeout(350)
            vw, vh = await ev('[LongDrive.renderer.view.width, LongDrive.renderer.view.height]')
            gw, gh = await ev('[LongDrive.game.view.W, LongDrive.game.view.H]')
            ok_sizes.append(vw == gw and vh == gh and await ev(FINITE))
        await page.screenshot(path=os.path.join(OUT, 'polish-after-resize.png'))
        d2 = await ev('LongDrive.game.dist')
        check('resize / rotate mid-run: road and camera follow the new size, numbers stay valid', all(ok_sizes), str(ok_sizes))
        check('…and the road keeps moving forward through every resize', d2 > d1, f'{d1:.0f} → {d2:.0f} m')
        # pause → Back to Menu → Play
        await page.keyboard.press('Escape'); await wait_state(ev, 'paused')
        d_pause = await ev('LongDrive.game.dist')
        await page.click('#btn-menu-pause'); await page.wait_for_timeout(250)
        if await ev("!!document.querySelector('#scr-confirm:not([hidden])')"): await page.click('#cf-yes')
        await wait_state(ev, 'ready'); await page.wait_for_timeout(400)
        d_back = await ev('LongDrive.game.dist')
        check('pause → Back to Menu: the road keeps rolling from where the run stopped', d_back >= d_pause and await ev('LongDrive.game.mode') == 'attract', f'{d_pause:.1f} → {d_back:.1f} m')
        check('…engine sound stops when leaving the run', not (await ev('LongDrive.audio.debugState()'))['engineOn'])
        await page.click('#menu-play'); await wait_state(ev, 'playing')
        d_again = await ev('LongDrive.game.runStartDist')
        check('Play again: no jump back, the new run counts from here', d_again >= d_back, f'{d_back:.1f} → {d_again:.1f} m')
        # crash → restart
        await ev(CRASH); await wait_state(ev, 'gameOver', 6000)
        d_over = await ev('LongDrive.game.dist')
        await page.wait_for_timeout(900); await page.click('#btn-restart'); await wait_state(ev, 'playing')
        check('restart after a crash: the road continues from the crash site', abs(await ev('LongDrive.game.runStartDist') - d_over) < 30, f'crash at {d_over:.1f}, restart at {await ev("LongDrive.game.runStartDist"):.1f}')
        # app hidden and shown again (phone locked / switched apps)
        await ev("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'))")
        await page.wait_for_timeout(300)
        hidden_state = await ev('LongDrive.state.current')
        await ev("Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange'))")
        await page.wait_for_timeout(300)
        check('app hidden mid-run: the game pauses (no driving blind in the background)', hidden_state == 'paused', hidden_state)
        await page.click('#btn-resume'); await wait_state(ev, 'playing')
        r0 = await ev('LongDrive.game.dist'); await page.wait_for_timeout(800); r1 = await ev('LongDrive.game.dist')
        check('…and resumes cleanly: road moving, numbers valid', r1 > r0 and await ev(FINITE), f'{r0:.0f} → {r1:.0f} m')
        check('no script errors through the whole map journey', not errs, '; '.join(errs)[:300])
        await ctx.close()

        # ================= real car sounds =================
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT)
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE + '?debug=1&seed=3'); await page.wait_for_timeout(2200)
        await ev('LongDrive.audio.loaded')
        man = await ev("fetch('assets/audio/audio.json').then(r => r.json())")
        S = man['sounds']
        pix = [k for k, m in S.items() if 'Pixabay' in m.get('source', '')]
        check('real car recordings in the manifest (engine, road, start, near miss, pass-by, crash, reward)',
              sorted(pix) == sorted(['engineLow', 'engineHigh', 'wind', 'engineStart', 'near', 'pass', 'crashCar', 'record']), str(sorted(pix)))
        check('no synthesised placeholder left in the game', not any('PLACEHOLDER' in m.get('source', '') for m in S.values()))
        check('every loop has loop points inside its file', all(0 < S[k]['loopStart'] < S[k]['loopEnd'] <= S[k]['sec'] for k in ('engineLow', 'engineHigh', 'wind')))
        st0 = (await ev('LongDrive.audio.debugState()'))['stats']['played']
        await page.click('#menu-play'); await wait_state(ev, 'playing'); await page.wait_for_timeout(300)
        s = await ev('LongDrive.audio.debugState()')
        check('run start: the start rev plays and the engine loops run', s['engineOn'] and s['stats']['played'].get('engineStart', 0) == st0.get('engineStart', 0) + 1, str(s['stats']['played'].get('engineStart')))
        await page.wait_for_timeout(1200)
        await ev(CRASH); await wait_state(ev, 'gameOver', 6000)
        s = await ev('LongDrive.audio.debugState()')
        check('crash: the real car-crash recording plays', s['stats']['played'].get('crashCar', 0) >= 1)
        await page.wait_for_timeout(1500)
        await page.click('#btn-menu-over'); await wait_state(ev, 'ready'); await page.wait_for_timeout(700)
        s = await ev('LongDrive.audio.debugState()')
        game_voices = [n for n in s['voiceNames'] if not n.startswith('ui')]
        check('back on the menu: no engine, road or crash sound still playing', not s['engineOn'] and not game_voices, str(s['voiceNames']))
        await ctx.close()

        # ================= files fail to load =================
        # 1) a scenery file that never loads: the game still starts, with fewer kinds of plant
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT)
        page = await ctx.new_page(); ev = page.evaluate
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.route('**/assets/scenery/palm-a.svg*', lambda r: r.abort())
        await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(4500)
        check('scenery file missing: the game still starts (menu, no error card)',
              await ev("LongDrive.state.current") == 'ready' and not await ev("!!document.getElementById('boot-error')") and not await ev("'palm-a' in LongDrive.game.assets.scenery"))
        await page.click('#menu-play'); await page.wait_for_timeout(1500)
        check('…and plays with no script errors', await ev('LongDrive.state.current') == 'playing' and not errs, '; '.join(errs)[:200])
        await ctx.close()
        # 2) a flaky connection: the car art fails once, then loads
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT)
        page = await ctx.new_page(); ev = page.evaluate
        fails = {'n': 0}
        async def flaky(route):
            if fails['n'] < 1: fails['n'] += 1; await route.abort()
            else: await route.continue_()
        await page.route('**/assets/vehicles/vehicles.json*', flaky)
        await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(4500)
        check('car data fails once: retried automatically, the game starts normally', fails['n'] == 1 and await ev("LongDrive.state.current") == 'ready' and not await ev("!!document.getElementById('boot-error')"))
        await ctx.close()
        # 3) offline with nothing cached: a plain message and a Try again button, not a dead screen
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT)
        page = await ctx.new_page(); ev = page.evaluate
        await page.route('**/assets/vehicles/**', lambda r: r.abort())
        await page.goto(BASE); await page.wait_for_timeout(6000)
        card = await ev("""(() => { const b = document.getElementById('boot-error'); if (!b) return null;
          const d = b.querySelector('details'); return { text: b.innerText, retry: !!document.getElementById('boot-retry'), detailsOpen: d ? d.open : null, detail: d ? d.textContent : '' }; })()""")
        await page.screenshot(path=os.path.join(OUT, 'polish-load-failed.png'))
        check('art cannot load at all: a plain "could not start" card with a Try again button',
              card and 'LongDrive could not start' in card['text'] and card['retry'], str(card)[:200])
        check('…the technical reason is folded away under Details (not shown to players unless opened)',
              card and card['detailsOpen'] is False and 'vehicles' in card['detail'] and 'vehicles' not in card['text'].split('Details')[0], str(card)[:200])
        await page.unroute('**/assets/vehicles/**')
        await page.click('#boot-retry'); await page.wait_for_timeout(4000)
        check('Try again (connection back): the game starts', await ev("document.documentElement.dataset && !document.getElementById('boot-error') && !!window.__LONGDRIVE_BOOTED__"))
        await ctx.close()

        # ================= public game: nothing for developers =================
        ctx = await b.new_context(**V); await ctx.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Polish'")
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE); await page.wait_for_timeout(2200)
        vis = await ev("""[...document.querySelectorAll('.dev-only, #debug, [data-test]')].filter(e => e.offsetParent !== null || getComputedStyle(e).display !== 'none' && e.getClientRects().length).map(e => e.id || e.className || e.dataset.test)""")
        check('public game: no debug overlay, no developer panels or test buttons visible anywhere', not vis and not await ev('!!window.LongDrive'), str(vis))
        texts = await ev("document.body.innerText")
        bad = [w for w in ('DEBUG', 'debug', 'schema', 'checksum', 'IndexedDB', 'localStorage', 'runId', 'undefined', 'NaN') if w in texts]
        check('public game: no technical words on screen (debug, schema, checksum, storage names, undefined, NaN)', not bad, str(bad))
        await ctx.close()

        await b.close()
    failed = results.count(False)
    print(f'\n{len(results) - failed}/{len(results)} passed  (Chrome, emulated phones; not Safari on a physical iPhone)')
    sys.exit(1 if failed else 0)

asyncio.run(main())
