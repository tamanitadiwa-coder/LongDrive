import asyncio, json, sys, re
from playwright.async_api import async_playwright
import os, sys as _sys; _sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import ROOT, OUT, LAUNCH, BASE as _BASE

BASE = _BASE   # same sub-path as GitHub Pages
VER = '0.7.0'
CACHE = f'longdrive-v{VER}'
results = []

def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

async def touch(cdp, typ, pts):
    await cdp.send('Input.dispatchTouchEvent', {'type': typ,
        'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})

async def swipe(cdp, x0, y0, dx, dy, steps=4, delay=0.008):
    await touch(cdp, 'touchStart', [(x0, y0)])
    for i in range(1, steps + 1):
        await asyncio.sleep(delay)
        await touch(cdp, 'touchMove', [(x0 + dx * i / steps, y0 + dy * i / steps)])
    await touch(cdp, 'touchEnd', [])

async def tap(cdp, x, y):
    await touch(cdp, 'touchStart', [(x, y)]); await touch(cdp, 'touchEnd', [])

CRASH_CAR = """(() => { const g = LongDrive.game; const c = { id: 1e9, type: 'sedan', color: 'red', lane: g.player.lane,
  lat: (g.player.lane - 1) * 3.6, len: 4.64, w: 1.84, z: g.dist + 14, prevZ: g.dist + 14, v: 5, threat: false, close: false, passed: false };
  g.traffic.cars.push(c); return true; })()"""

async def wait_state(page, st, ms=4000):
    for _ in range(ms // 50):
        if await page.evaluate('LongDrive.state.current') == st: return True
        await page.wait_for_timeout(50)
    return False

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(**LAUNCH)

        # ================= Desktop =================
        ctx = await browser.new_context(viewport={'width': 1280, 'height': 800}, device_scale_factor=2); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        page = await ctx.new_page(); ev = page.evaluate
        await page.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        errors, failed_req = [], []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        page.on('response', lambda r: failed_req.append(f'{r.status} {r.url}') if r.status >= 400 else None)
        await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(1800)
        check('sub-path: every request succeeded (relative paths OK)', not failed_req, '; '.join(failed_req))
        check('desktop: no JS errors', not errors, '; '.join(errors))
        check('title is LongDrive', await page.title() == 'LongDrive')
        idx = open(ROOT + '/index.html').read()
        vers = set(re.findall(r"\?v=([0-9.]+)", idx)) | set(re.findall(r"var expected = '([0-9.]+)'", idx))
        vers |= set(re.findall(r"version: '([0-9.]+)'", open(ROOT + '/js/config.js').read()))
        vers |= set(re.findall(r"longdrive-v([0-9.]+)", open(ROOT + '/sw.js').read()))
        check('release: one version everywhere (index, config, sw)', vers == {VER}, str(vers))
        mods = await ev("performance.getEntriesByType('resource').map(e=>e.name).filter(n=>n.includes('/js/'))")
        check('all 31 modules loaded via versioned ?v= addresses', len(mods) == 31 and all(m.endswith('?v=' + VER) for m in mods), str(len(mods)))
        man = await ev("fetch(document.querySelector('link[rel=manifest]').href).then(r=>r.json())")
        check('manifest: LongDrive, portrait, standalone', man['name'] == 'LongDrive' and man['orientation'] == 'portrait' and man['display'] == 'standalone')
        check('fonts: Saira loaded', await ev("document.fonts.check('italic 800 20px Saira')"))
        v = await ev('LongDrive.renderer.view'); buf = await ev('[LongDrive.renderer.ctx.canvas.width, LongDrive.renderer.ctx.canvas.height]')
        check('desktop: portrait column 400x800 @2x', v['width'] == 400 and v['height'] == 800 and buf == [800, 1600], f'{v} {buf}')
        check('start screen: visible with "Tap to start"', await ev("document.getElementById('scr-start').classList.contains('on') && /tap to start/i.test(document.getElementById('start-cta').textContent)"))
        d0 = await ev('LongDrive.game.dist'); await page.wait_for_timeout(500)
        check('start screen: road already moving (attract mode)', await ev('LongDrive.game.dist') > d0 + 5)
        s0 = await ev('[LongDrive.loop.stats.totalSteps, performance.now()]'); await page.wait_for_timeout(2000)
        s1 = await ev('[LongDrive.loop.stats.totalSteps, performance.now()]')
        rate = (s1[0] - s0[0]) / ((s1[1] - s0[1]) / 1000)
        check('loop: ~60 updates/sec', 57 <= rate <= 63, f'{rate:.1f}/s')

        await page.keyboard.press('Space'); await page.wait_for_timeout(200)
        check('Space: start screen → playing', await ev('LongDrive.state.current') == 'playing' and await ev('LongDrive.game.mode') == 'run')
        check('start screen hidden, pause button shown', await ev("!document.getElementById('scr-start').classList.contains('on') && document.getElementById('hud-pause').classList.contains('on')"))
        await page.keyboard.press('ArrowLeft'); await page.wait_for_timeout(300)
        check('keys: ← moves one lane left', await ev('LongDrive.game.player.lane') == 0)
        await page.keyboard.press('KeyD'); await page.wait_for_timeout(300)
        await page.keyboard.press('KeyD'); await page.wait_for_timeout(300)
        check('keys: D twice → right lane', await ev('LongDrive.game.player.lane') == 2)
        await page.keyboard.press('ArrowRight'); await page.wait_for_timeout(300)
        check('keys: cannot leave the road', await ev('LongDrive.game.player.lane') == 2 and abs(await ev('LongDrive.game.player.lat') - 3.6) < 0.01)
        before = await ev('LongDrive.input.stats.keys')
        await ev("window.dispatchEvent(new KeyboardEvent('keydown',{code:'ArrowLeft',repeat:true}))"); await page.wait_for_timeout(150)
        check('keys: held-key auto-repeat ignored', await ev('LongDrive.input.stats.keys') == before and await ev('LongDrive.game.player.lane') == 2)
        await page.keyboard.press('ArrowDown'); await page.wait_for_timeout(50)
        check('page did not scroll from keys', await ev('scrollY') == 0)
        sc0 = await ev('LongDrive.game.scoring.score'); await page.wait_for_timeout(1000)
        sc1 = await ev('LongDrive.game.scoring.score')
        check('score rises with distance', sc1 > sc0 + 20, f'{sc0} → {sc1}')
        hud_score = await ev("document.getElementById('hud-score-val').textContent.replace(/,/g,'')")
        check('HUD shows the live score', abs(int(hud_score) - sc1) < 120, f'HUD {hud_score} vs {sc1}')
        await page.keyboard.press('Escape'); await page.wait_for_timeout(100)
        check('Esc: playing → paused, pause screen shown', await ev("LongDrive.state.current === 'paused' && document.getElementById('scr-pause').classList.contains('on')"))
        dP = await ev('LongDrive.game.dist'); await page.wait_for_timeout(400)
        check('paused: world frozen', await ev('LongDrive.game.dist') == dP)
        await page.click('#btn-resume'); await page.wait_for_timeout(100)
        check('Resume button → playing (same run)', await ev("LongDrive.state.current") == 'playing' and await ev('LongDrive.game.dist') >= dP)
        await page.click('#hud-pause'); await page.wait_for_timeout(100)
        check('Pause button → paused', await ev("LongDrive.state.current") == 'paused')
        await page.click('#btn-restart-pause'); await page.wait_for_timeout(150)
        check('Restart (pause screen) → fresh run', await ev("LongDrive.state.current") == 'playing' and await ev('LongDrive.game.runTime') < 0.5)
        await ev("Object.defineProperty(document,'hidden',{configurable:true,get:()=>true}); document.dispatchEvent(new Event('visibilitychange'))")
        await page.wait_for_timeout(100)
        check('hidden: auto-pause', await ev('LongDrive.state.current') == 'paused')
        await ev("Object.defineProperty(document,'hidden',{configurable:true,get:()=>false}); document.dispatchEvent(new Event('visibilitychange'))")
        await page.wait_for_timeout(200)
        check('visible again: stays paused until the player resumes', await ev('LongDrive.state.current') == 'paused')
        await page.keyboard.press('KeyP'); await page.wait_for_timeout(100)
        check('P: resumes', await ev('LongDrive.state.current') == 'playing')
        await page.wait_for_timeout(400)
        await ev(CRASH_CAR)
        check('collision → crash → game-over screen', await wait_state(page, 'gameOver') and await ev("document.getElementById('scr-over').classList.contains('on')"))
        res = await ev('LongDrive.lastResult'); data = await ev('LongDrive.storage.data')
        check('game over: score saved as best, run counted', data['best'] == res['score'] > 0 and data['stats']['runs'] == 1, json.dumps(data))
        check('game over: NEW BEST shown on first run', await ev("document.getElementById('over-new').classList.contains('on')"))
        await page.mouse.click(640, 150); await page.wait_for_timeout(200)
        check('game over: stray tap does not restart', await ev('LongDrive.state.current') == 'gameOver')
        await page.click('#btn-restart'); await page.wait_for_timeout(200)
        check('Restart button → new run', await ev("LongDrive.state.current") == 'playing' and await ev('LongDrive.game.runTime') < 0.5)
        await page.wait_for_timeout(300); await ev(CRASH_CAR)
        await wait_state(page, 'gameOver')
        await page.keyboard.press('Enter'); await page.wait_for_timeout(200)
        check('Enter key restarts from game over', await ev("LongDrive.state.current") == 'playing')
        await page.reload(); await page.wait_for_timeout(1500)
        d2 = await ev('LongDrive.storage.data')
        check('best score + runs survive reload', d2['best'] == data['best'] and d2['stats']['runs'] == 2, json.dumps(d2))
        check('HUD shows saved best after reload', await ev("document.getElementById('hud-best-val').textContent.replace(/,/g,'')") == str(d2['best']))
        # edit storage with the game CLOSED (a live game saves when it is left, e.g. a run checkpoint)
        url0 = page.url
        await page.goto(url0.split('?')[0] + 'manifest.webmanifest'); await page.wait_for_timeout(200)
        await ev("localStorage.setItem('longdrive.save','{bad')"); errors.clear(); await page.goto(url0); await page.wait_for_timeout(1500)
        check('storage: corrupt main save → restored from backup copy', not errors and await ev('LongDrive.storage.data.best') == data['best'] and await ev('LongDrive.storage.restoredFromBackup') and await ev("LongDrive.state.current") == 'ready')
        await ev("localStorage.setItem('longdrive.save','{bad'); localStorage.setItem('longdrive.save.bak','{bad')"); errors.clear(); await page.reload(); await page.wait_for_timeout(1500)
        check('storage: both quick copies corrupt → progress recovered from the save history (IndexedDB)', not errors and await ev('LongDrive.storage.data.best') == data['best'] and await ev('LongDrive.storage.restoredFrom') == 'history' and await ev("LongDrive.state.current") == 'ready')
        await ev("localStorage.setItem('longdrive.save','{bad'); localStorage.setItem('longdrive.save.bak','{bad'); new Promise(r => { const q = indexedDB.deleteDatabase('longdrive'); q.onsuccess = q.onerror = q.onblocked = () => r(0); })")
        errors.clear(); await page.reload(); await page.wait_for_timeout(1500)
        check('storage: every copy unreadable → game still starts, original parked, never silently overwritten', not errors and await ev("LongDrive.state.current") == 'ready'
              and await ev("localStorage.getItem('longdrive.save.unreadable') !== null") and await ev('!!LongDrive.storage.loadError'))
        await ev("localStorage.clear(); localStorage.setItem('longdrive.save', JSON.stringify({version:1,best:500,stats:{runs:3}}))"); await page.reload(); await page.wait_for_timeout(1500)
        check('storage: older save (no new stats fields) loads fine', await ev('LongDrive.storage.data.best') == 500 and await ev('LongDrive.storage.data.stats.bestCombo') == 0)
        await page.goto(BASE); await page.wait_for_timeout(1500)
        check('normal mode: no overlay, no global, booted, no error box', await ev(f"!document.getElementById('debug') && !window.LongDrive && window.__LONGDRIVE_BOOTED__ === '{VER}' && !document.getElementById('boot-error')"))
        await ev("setTimeout(() => { throw new Error('probe-error') }, 0)"); await page.wait_for_timeout(200)
        check('safety net: runtime error shown on screen', 'probe-error' in (await ev("(document.getElementById('boot-error')||{}).textContent||''")))
        await ctx.close()

        # ================= iPhone 15 emulation =================
        ctx = await browser.new_context(viewport={'width': 393, 'height': 852}, device_scale_factor=3, is_mobile=True, has_touch=True,
            user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        page = await ctx.new_page(); ev = page.evaluate
        await page.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        await page.goto(BASE + '?debug=1&seed=5'); await page.wait_for_timeout(1800)
        cdp = await ctx.new_cdp_session(page)
        v = await ev('LongDrive.renderer.view'); buf = await ev('[LongDrive.renderer.ctx.canvas.width, LongDrive.renderer.ctx.canvas.height]')
        check('iphone: fills 393x852, buffer 1179x2556 (3x)', v['width'] == 393 and v['height'] == 852 and buf == [1179, 2556], f'{v} {buf}')
        await swipe(cdp, 200, 500, 30, 2); await page.wait_for_timeout(150)
        check('start screen: a swipe neither starts nor steers', await ev("LongDrive.state.current") == 'ready')
        await tap(cdp, 200, 400); await page.wait_for_timeout(150)
        check('tap: start screen → playing', await ev("LongDrive.state.current") == 'playing')
        await ev("LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0")  # deterministic from here
        lane = lambda: ev('LongDrive.game.player.lane')
        await swipe(cdp, 200, 500, 30, 2); await page.wait_for_timeout(250)
        check('swipe right 30px → one lane right', await lane() == 2)
        await swipe(cdp, 200, 500, -30, 2); await page.wait_for_timeout(250)
        check('swipe left 30px → back to centre', await lane() == 1)
        await touch(cdp, 'touchStart', [(200, 500)])
        for x in [170, 140, 100, 60, 120, 220, 300, 200, 90]:
            await asyncio.sleep(0.01); await touch(cdp, 'touchMove', [(x, 503)])
        await touch(cdp, 'touchEnd', []); await page.wait_for_timeout(250)
        check('one long wobbling gesture → exactly one lane', await lane() == 0, f'lane {await lane()}')
        await swipe(cdp, 200, 500, 23, 0, steps=2); await page.wait_for_timeout(250)
        check('short 23px swipe recognised', await lane() == 1)
        await swipe(cdp, 200, 500, 16, 0); await page.wait_for_timeout(250)
        check('16px nudge ignored', await lane() == 1)
        await swipe(cdp, 200, 400, 10, 120); await page.wait_for_timeout(250)
        check('vertical swipe ignored', await lane() == 1)
        await swipe(cdp, 200, 500, -30, 0, steps=2, delay=0.004); await swipe(cdp, 200, 500, 30, 0, steps=2, delay=0.004)
        await swipe(cdp, 200, 500, 30, 0, steps=2, delay=0.004); await page.wait_for_timeout(500)
        check('rapid swipes (L,R,R) all applied in order', await lane() == 2, f'lane {await lane()}')
        await ev("""(()=>{const s=document.getElementById('stage');const o={pointerId:77,pointerType:'touch',isPrimary:true,bubbles:true};
            s.dispatchEvent(new PointerEvent('pointerdown',{...o,clientX:200,clientY:500}));
            s.dispatchEvent(new PointerEvent('pointerup',{...o,clientX:160,clientY:503}));})()""")
        await page.wait_for_timeout(250)
        check('fast flick (lifted before a move event) recognised', await lane() == 1)
        check('no scroll / zoom after gestures', await ev('[scrollX, scrollY, visualViewport.scale]') == [0, 0, 1])
        prevented = await ev("""(()=>{const t=new Touch({identifier:9,target:document.body,clientX:10,clientY:10});
            const e=new TouchEvent('touchmove',{touches:[t],cancelable:true,bubbles:true});document.body.dispatchEvent(e);return e.defaultPrevented;})()""")
        check('touchmove default prevented (no bounce)', prevented)
        css = await ev("""[getComputedStyle(document.body).touchAction, getComputedStyle(document.body).overscrollBehaviorY,
            getComputedStyle(document.body).position, document.querySelector('meta[name=viewport]').content.includes('viewport-fit=cover')]""")
        check('CSS: touch-action none, overscroll none, fixed body, viewport-fit=cover', css == ['none', 'none', 'fixed', True], str(css))
        lat = await ev('LongDrive.game.player.lastLatency')
        check('input → game reacts within one update (≤17ms)', lat <= 17, f'{lat:.1f} ms')
        await ev("""(() => { const g = LongDrive.game; const l = (g.player.lane + 1) % 3; g.traffic.cars.push({ id: 3e9, type: 'van', color: 'orange', lane: l,
          lat: (l - 1) * 3.6, len: 5.24, w: 2, z: g.dist + 80, prevZ: g.dist + 80, v: 14, threat: false, close: false, passed: false }); })()""")
        await page.wait_for_timeout(200)
        tr = await ev("(()=>{const g=LongDrive.game;const c=g.traffic.cars.find(c=>c.id===3e9);return c?[c.z-g.dist, c.id]:null})()")
        await page.wait_for_timeout(300)
        tr2 = await ev(f"(()=>{{const g=LongDrive.game;const c=g.traffic.cars.find(x=>x.id==={tr[1] if tr else -1});return c?c.z-g.dist:null}})()")
        check('traffic spawns and approaches the player', tr is not None and tr2 is not None and tr2 < tr[0], f'{tr} → {tr2}')
        await ev("LongDrive.game.traffic.cars.length = 0")
        check('still playing before button checks', await ev("LongDrive.game.mode") == 'run', await ev("LongDrive.game.mode"))
        bx = await page.locator('#hud-pause').bounding_box()
        await tap(cdp, bx['x'] + 20, bx['y'] + 20); await page.wait_for_timeout(200)
        st = await ev("[LongDrive.state.current, LongDrive.game.mode, document.getElementById('hud-pause').className, JSON.stringify(LongDrive.input.recent.slice(-3))]")
        check('touch: pause button works', st[0] == 'paused', str(st) + ' box ' + str(bx))
        bx = await page.locator('#btn-resume').bounding_box()
        await tap(cdp, bx['x'] + 40, bx['y'] + 20); await page.wait_for_timeout(200)
        check('touch: resume button works', await ev("LongDrive.state.current") == 'playing')
        # near misses in the live game (Stage 2.3 strict rules)
        await ev("LongDrive.game.traffic.cars.length = 0")
        add_car = """((id, dz) => { const g = LongDrive.game; const l = g.player.lane; g.traffic.cars.push({ id, type: 'hatch', color: 'blue', lane: l,
          lat: (l - 1) * 3.6, len: 4, w: 1.56, z: g.dist + dz, prevZ: g.dist + dz, v: 10, passed: false }); })"""
        # 1) a comfortable real touch swipe (~0.4 s before contact) is NOT a near miss
        await ev(f"{add_car}(2e9, 45)")
        nm0 = await ev('LongDrive.game.scoring.nearMisses')
        dodged = False
        for _ in range(400):
            ttc = await ev("(()=>{const g=LongDrive.game;const c=g.traffic.cars.find(x=>x.id===2e9);return c?(c.z-g.dist-(4+4.56)/2*0.92)/(g.speed-c.v):-1})()")
            if 0 < ttc < 0.6:
                ln = await lane()
                await swipe(cdp, 200, 500, -30 if ln > 0 else 30, 0, steps=1, delay=0); dodged = True; break
            await page.wait_for_timeout(5)
        await page.wait_for_timeout(1000)
        enc = await ev('LongDrive.game.lastEncounter')
        check('near miss: a comfortable touch-swipe dodge (~0.5 s spare) does not count', dodged and await ev('LongDrive.game.scoring.nearMisses') == nm0
              and enc['verdict'] != 'near' and await ev("LongDrive.state.current") == 'playing', str(enc))
        # 2) a last-moment swerve (perfectly timed by the test, 0.09 s before contact) is one genuine near miss
        await ev(f"{add_car}(2e9 + 1, 45); LongDrive.game.testDodge = {{ id: 2e9 + 1, ttc: 0.09 }}")
        for _ in range(100):
            if await ev("(()=>{const c=LongDrive.game.traffic.cars.find(x=>x.id===2e9+1);return !c||(c.enc&&c.enc.done)})()"): break
            await page.wait_for_timeout(50)
        await page.wait_for_timeout(100)
        enc = await ev('LongDrive.game.lastEncounter')
        check('near miss: last-moment swerve counts exactly once in the live game', await ev('LongDrive.game.scoring.nearMisses') == nm0 + 1 and enc['verdict'] == 'near', str(enc))
        check('near miss: distinctive "NEAR MISS +points" pop-up shown', await ev("[...document.querySelectorAll('.popup')].some(p => p.classList.contains('go') && p.classList.contains('nm') && /^NEAR MISS \\+\\d+$/.test(p.textContent))"))
        await touch(cdp, 'touchStart', [(100, 500)]); await touch(cdp, 'touchStart', [(100, 500), (300, 500)])
        await touch(cdp, 'touchMove', [(100, 500), (340, 500)]); await touch(cdp, 'touchEnd', []); await page.wait_for_timeout(150)
        check('two fingers: no errors', not errors, '; '.join(errors))
        await page.set_viewport_size({'width': 852, 'height': 393}); await page.wait_for_timeout(300)
        check('landscape: rotate notice shown', await ev("getComputedStyle(document.getElementById('rotate')).display") == 'flex')
        await page.set_viewport_size({'width': 393, 'height': 852}); await page.wait_for_timeout(300)
        check('back to portrait: canvas restored', (await ev('LongDrive.renderer.view'))['width'] == 393)
        await page.wait_for_timeout(3000)
        perf = await ev("[LongDrive.loop.stats.fps, LongDrive.loop.stats.workMs, LongDrive.renderer.view.dpr, LongDrive.loop.stats.worstFrameMs]")
        print(f'      perf (headless Chrome, software rendering — indicative only): fps {perf[0]}  work {perf[1]:.2f} ms/frame  dpr {perf[2]}')
        await ctx.close()

        # ================= Offline under /LongDrive/ =================
        ctx = await browser.new_context(viewport={'width': 393, 'height': 852}); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        page = await ctx.new_page(); ev = page.evaluate
        await page.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        await page.goto(BASE + '?sw=1&debug=1')
        await ev('navigator.serviceWorker.ready.then(()=>true)'); await page.wait_for_timeout(1200)
        scope = await ev('navigator.serviceWorker.getRegistration().then(r=>r.scope)')
        check('sw: scope is /LongDrive/', scope.endswith('/LongDrive/'), scope)
        cached = await ev(f"caches.open('{CACHE}').then(c=>c.keys()).then(k=>k.length)")
        check('sw: all 141 core files cached (code, art, sound, garage, fonts)', cached == 141, str(cached))
        await ctx.set_offline(True)
        await page.goto(BASE + '?sw=1&debug=1'); await page.wait_for_timeout(1800)
        check('offline: game loads, art decodes, start screen ready', await ev("!!window.LongDrive && LongDrive.state.current === 'ready' && !!LongDrive.game") and not errors, '; '.join(errors))
        await page.keyboard.press('Space'); await page.wait_for_timeout(800)
        check('offline: playable', await ev("LongDrive.state.current === 'playing' && LongDrive.game.dist > 10"))
        await ctx.set_offline(False)
        await ctx.close()

        # ================= Release update (fresh visit, as on a phone) =================
        ctx = await browser.new_context(viewport={'width': 393, 'height': 852}); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        page = await ctx.new_page(); ev = page.evaluate
        await page.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        await page.goto(BASE + '?sw=1&debug=1')
        await page.wait_for_function('!!navigator.serviceWorker.controller', timeout=8000)
        await page.wait_for_timeout(2000)  # let the first install settle, like a real first visit
        swp = ROOT + '/sw.js'; orig = open(swp).read()
        open(swp, 'w').write(orig.replace(CACHE, 'longdrive-v9.9.9'))
        try:
            loads = []
            page.on('load', lambda: loads.append(1))
            await page.goto(BASE + '?sw=1&debug=1')
            keys = []; nudged = False
            for i in range(40):
                await page.wait_for_timeout(1000)
                try: keys = await ev('caches.keys()')
                except Exception: continue
                if keys == ['longdrive-v9.9.9']: break
                # Headless Chrome in this test environment sometimes leaves the
                # launch-time update() pending without fetching sw.js (seen on
                # v0.2.8 too). After 10 s, check again — as the game itself does
                # whenever it returns to the foreground.
                if i == 10 and len(keys) == 1:
                    nudged = True
                    await ev("navigator.serviceWorker.getRegistration().then(r => r.update()).catch(() => {})")
            if nudged: print('      note: update check repeated by the test after 10 s (headless-Chrome stall)')
            await page.wait_for_timeout(1500)
            check('update: new release replaces old cache', keys == ['longdrive-v9.9.9'], str(keys))
            check('update: running session NOT reloaded mid-session (would replay the opening)',
                  len(loads) == 1 and await ev("LongDrive.state.current") == 'ready', f'loads {len(loads)}')
            await page.goto(BASE + '?sw=1&debug=1'); await page.wait_for_timeout(1500)
            check('update: next launch opens under the new release, game ready',
                  await ev("caches.keys()") == ['longdrive-v9.9.9'] and await ev("!!navigator.serviceWorker.controller && LongDrive.state.current === 'ready'"))
        finally:
            open(swp, 'w').write(orig)
        await ctx.close()
        await browser.close()

    bad = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(bad)}/{len(results)} passed')
    sys.exit(1 if bad else 0)

asyncio.run(main())
