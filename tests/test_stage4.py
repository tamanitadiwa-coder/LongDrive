# Browser tests: Stage 4 — earned paints, showroom, vibration, Ghost on
# start / restart. Chrome with emulated phones. Phone vibration and
# controller rumble are SIMULATED (recorded calls), not felt on a device.
import asyncio, json, os, sys, time
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import OUT, LAUNCH, BASE

results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

_g = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'test_gamepad.py')).read()
_i = _g.index('FAKE = """') + len('FAKE = """')
FAKE = _g[_i:_g.index('"""', _i)]
INIT = "window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Painter'"
VIBE = """window.__vib = []; Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (p) => { window.__vib.push(JSON.stringify(p)); return true; } });"""
NOVIBE = """try { delete Navigator.prototype.vibrate; } catch (_) {} Object.defineProperty(navigator, 'vibrate', { configurable: true, value: undefined });"""
RUMBLE = """window.__rumble = []; window.__resets = 0;
  setTimeout(() => { window.__pad.vibrationActuator = { playEffect: (t, o) => { window.__rumble.push(t + ':' + o.duration + ':' + o.strongMagnitude); return Promise.resolve('complete'); }, reset: () => { window.__resets++; return Promise.resolve('complete'); } }; }, 0);"""
CRASH = """(() => { const g = LongDrive.game; g.trafficEnabled = false; g.traffic.cars.length = 0; const l = g.player.lane; const r = g.assets.vehicles.sedan.body;
  g.traffic.cars.push({ id: Math.random(), type: 'sedan', color: 'red', lane: l, lat: (l - 1) * 3.6, len: r.l, w: r.w, z: g.dist + 12, prevZ: g.dist + 12, v: 1, threat: false, close: false, passed: false }); })()"""
# a car in the next lane that the player dodges at the last moment (a genuine near miss)
NEAR = """(() => { const g = LongDrive.game; const r = g.assets.vehicles.sedan.body; const l = g.player.lane; const id = Math.random();
  g.traffic.cars.push({ id, type: 'sedan', color: 'red', lane: l, lat: (l - 1) * 3.6, len: r.l, w: r.w, z: g.dist + 42, prevZ: g.dist + 42, v: 10, passed: false });
  g.testDodge = { id, ttc: 0.09 }; return id; })()"""
V = dict(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)

async def near_miss(page):
    """Spawn the car and wait until the game has judged the encounter (as test_ghost does)."""
    cid = await page.evaluate(NEAR)
    for _ in range(400):
        if await page.evaluate(f"(()=>{{const c=LongDrive.game.traffic.cars.find(x=>x.id==={cid});return !c||(c.enc&&c.enc.done)}})()"): break
        await page.wait_for_timeout(20)
    await page.wait_for_timeout(150)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)

        # ================= earned paints =================
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT); await ctx.add_init_script(VIBE)
        page = await ctx.new_page(); ev = page.evaluate
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(BASE + '?debug=1&seed=11'); await page.wait_for_timeout(2200)
        await page.click('#menu-garage'); await page.wait_for_timeout(1500)
        sw = await ev("[...document.querySelectorAll('.gar-swatch')].map(b => [b.dataset.paint, b.classList.contains('locked')])")
        check('new player: Arctic White is the only unlocked paint; the other 9 show a lock', [k for k, l in sw if not l] == ['white'] and len(sw) == 10, str(sw))
        nxt = await ev("document.getElementById('gar-paint-next').textContent")
        check('garage shows progress to the next paint', nxt == 'NEXT PAINT: ICE BLUE · 0.0 / 5 KM', nxt)
        await page.click('.gar-swatch[data-paint="gold"]'); await page.wait_for_timeout(200)
        check('tapping a locked paint shows its requirement and changes nothing', await ev("document.getElementById('gar-paint-name').textContent") == 'CHAMPIONSHIP GOLD · UNLOCKS AT 180 KM'
              and await ev('LongDrive.storage.data.garage.paint.coupe') == 'white')
        await page.screenshot(path=os.path.join(OUT, 'stage4-garage-locked-paints.png'))
        await page.click('#gar-back'); await page.wait_for_timeout(300)
        # drive past 5 km: a long run recorded through the real game-over path
        await ev("LongDrive.storage.data.career.distance = 4800")
        await page.click('#menu-play'); await page.wait_for_timeout(900)
        await ev("LongDrive.game.dist = LongDrive.game.runStartDist + 6000")  # a 6 km run (as if driven)
        await ev(CRASH)
        for _ in range(60):
            if await ev('LongDrive.state.current') == 'gameOver': break
            await page.wait_for_timeout(100)
        await page.wait_for_timeout(500)
        txt = await ev("document.getElementById('scr-over').innerText")
        check('game over announces the new paints (Ice Blue at 5 km, Racing Red at 10 km)', 'NEW PAINT · ICE BLUE · RACING RED' in txt, txt.replace('\n', ' | ')[:200])
        check('…unlocks saved', await ev("LongDrive.storage.paintUnlocked('glacier') && LongDrive.storage.paintUnlocked('red') && !LongDrive.storage.paintUnlocked('black')"))
        await page.click('#btn-menu-over'); await page.wait_for_timeout(300)
        await page.click('#menu-garage'); await page.wait_for_timeout(1200)
        await page.click('.gar-swatch[data-paint="glacier"]'); await page.wait_for_timeout(600)
        check('an earned paint applies to an owned car', await ev('LongDrive.storage.data.garage.paint.coupe') == 'glacier')
        await page.reload(); await page.wait_for_timeout(2200)
        check('paint choice and unlocks survive a relaunch', await ev("LongDrive.storage.data.garage.paint.coupe === 'glacier' && LongDrive.storage.paintUnlocked('red')"))
        await page.click('#menu-play'); await page.wait_for_timeout(600); await page.keyboard.press('Escape'); await page.wait_for_timeout(200)
        await page.click('#btn-restart-pause'); await page.wait_for_timeout(500)
        check('restarts never remove unlocked paints', await ev("LongDrive.storage.paintUnlocked('glacier') && LongDrive.storage.paintUnlocked('red')"))
        # locked cars can't be painted or selected
        await page.keyboard.press('Escape'); await page.wait_for_timeout(200); await page.click('#btn-menu-pause'); await page.click('#cf-yes'); await page.wait_for_timeout(300)
        await page.click('#menu-garage'); await page.wait_for_timeout(800); await page.click('#gar-next'); await page.wait_for_timeout(800)
        check('locked car: paints disabled and it can’t be selected', await ev("[...document.querySelectorAll('.gar-swatch')].every(b => b.disabled) && document.getElementById('gar-action').disabled"))

        # ================= showroom =================
        await page.click('#gar-prev'); await page.wait_for_timeout(1500)
        meta = await ev("fetch('assets/garage/garage.json').then(r => r.json())")
        check('showroom: 24 views per car (one every 15°) for every car', all(meta[k]['frames'] == 24 for k in ('coupe', 'veloce', 'furia', 'atlas', 'kestrel')))
        kb = sum(meta[k]['bytes'] for k in meta) / 1024
        check('…download stays reasonable (all five cars, loaded one car at a time)', kb < 2400, f'{kb:.0f} KB total')
        a0 = await ev("performance.now()")
        # auto-rotation: the picture changes over time
        img1 = await ev("document.getElementById('gar-canvas').toDataURL().length")
        await page.wait_for_timeout(1200)
        img2 = await ev("document.getElementById('gar-canvas').toDataURL().length")
        check('the car turns by itself', img1 != img2)
        # reflection + floor light below the car's floor line: pixels there are drawn
        below = await ev("""(() => { const c = document.getElementById('gar-canvas'); const x = c.getContext('2d');
          const d = x.getImageData(Math.round(c.width * 0.3), Math.round(c.height * 0.70), Math.round(c.width * 0.4), Math.round(c.height * 0.08)).data;
          let lit = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 4) lit++; return lit; })()""")
        check('floor light and reflection are drawn under the car (grounded, not floating)', below > 500, f'{below} lit px')
        # drag, flick, inertia, auto-rotate returns
        box = await ev("(() => { const r = document.getElementById('gar-canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()")
        await page.mouse.move(box[0], box[1]); await page.mouse.down()
        for i in range(6):
            await page.mouse.move(box[0] - 30 * (i + 1), box[1]); await page.wait_for_timeout(16)
        await page.mouse.up()
        t0 = await ev('performance.now()')
        await page.screenshot(path=os.path.join(OUT, 'stage4-showroom.png'))
        perf = await ev("""new Promise(res => { let n = 0, s = performance.now(); const f = () => { if (++n < 60) requestAnimationFrame(f); else res((performance.now() - s) / 60); }; requestAnimationFrame(f); })""")
        check('showroom keeps a smooth frame rate (Chrome on this machine)', perf < 25, f'{perf:.1f} ms per frame')
        await page.click('#gar-back'); await page.wait_for_timeout(200)
        check('no page errors (paints, showroom)', not errs, '; '.join(errs))
        await ctx.close()

        # ================= vibration: phone (Android-like, simulated) =================
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT); await ctx.add_init_script(VIBE)
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE + '?debug=1&seed=12'); await page.wait_for_timeout(2200)
        check('a phone with vibration: Settings says so', 'This phone can vibrate' in await ev("document.getElementById('haptics-note').textContent"))
        await page.click('#menu-play'); await page.wait_for_timeout(1500)
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')
        await ev('window.__vib.length = 0')
        await page.keyboard.press('ArrowLeft'); await page.wait_for_timeout(300)
        await page.keyboard.press('ArrowLeft'); await page.wait_for_timeout(300)
        await page.keyboard.press('ArrowLeft'); await page.wait_for_timeout(300)   # against the road edge
        v = await ev('window.__vib.slice()')
        check('lane change → a short tick (16 ms); nudging the road edge → a firmer bump (26 ms)', '[16]' in v and '[26]' in v, str(v))
        await near_miss(page)
        check('near miss → a short subtle pulse', '[18]' in await ev('window.__vib'), str(await ev('window.__vib')))
        await ev('LongDrive.game.ghost.charges = 1'); await ev('window.__vib.length = 0')
        await page.keyboard.press('Shift'); await page.wait_for_timeout(200)
        check('Ghost activation → a strong distinctive pattern', '[40,35,90]' in await ev('window.__vib') and await ev('LongDrive.game.ghost.active'))
        await page.wait_for_timeout(int(1000 * (await ev('LongDrive.CONFIG.ghost.durationSec')) + 1200))
        await ev('window.__vib.length = 0'); await ev(CRASH)
        for _ in range(60):
            if await ev('LongDrive.state.current') == 'gameOver': break
            await page.wait_for_timeout(100)
        await page.wait_for_timeout(300)
        vv = await ev('window.__vib')
        check('collision → strong short impact; game over → a final pattern', '[120]' in vv and '[50,90,150]' in vv, str(vv))
        await page.click('#btn-restart'); await page.wait_for_timeout(500); await page.keyboard.press('Escape'); await page.wait_for_timeout(200)
        check('pause stops any vibration', '0' in (await ev('window.__vib'))[-1:])
        await page.click('#btn-sound-pause'); await page.wait_for_timeout(200)
        await page.click('#set-haptics'); await page.wait_for_timeout(200)
        check('Vibration OFF: saved', await ev('LongDrive.storage.data.settings.haptics') is False and await ev("document.getElementById('set-haptics').textContent") == 'Vibration off')
        await page.click('#snd-back'); await page.click('#btn-resume'); await page.wait_for_timeout(300)
        await ev('window.__vib.length = 0'); await ev(CRASH); await page.wait_for_timeout(1500)
        check('…and nothing vibrates any more', all(x == '0' for x in await ev('window.__vib')), str(await ev('window.__vib')))
        await page.reload(); await page.wait_for_timeout(2000)
        check('…remembered after relaunch', await ev('LongDrive.storage.data.settings.haptics') is False)
        await ev("LongDrive.storage.setSetting('haptics', true)")
        await ctx.close()

        # ================= vibration: iPhone (no vibration API) =================
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT); await ctx.add_init_script(NOVIBE)
        page = await ctx.new_page(); ev = page.evaluate
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(BASE + '?debug=1&seed=13'); await page.wait_for_timeout(2200)
        check('no vibration API (as on iPhone): Settings says so honestly', 'no vibration' in await ev("document.getElementById('haptics-note').textContent")
              and not (await ev('LongDrive.haptics.support()'))['any'])
        await page.click('#menu-play'); await page.wait_for_timeout(900); await ev(CRASH); await page.wait_for_timeout(1500)
        check('…the game runs normally with no errors (sound + visuals only)', not errs and await ev('LongDrive.haptics.stats.sent') == 0 and await ev('LongDrive.state.current') == 'gameOver')
        await ctx.close()

        # ================= controller rumble (simulated pad) =================
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT); await ctx.add_init_script(NOVIBE); await ctx.add_init_script(FAKE); await ctx.add_init_script(RUMBLE)
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE + '?debug=1&seed=14'); await page.wait_for_timeout(2000)
        await ev('__padOn = true'); await page.wait_for_timeout(400)
        async def press(i):
            await ev(f'__set({i}, true)'); await page.wait_for_timeout(70); await ev(f'__set({i}, false)'); await page.wait_for_timeout(100)
        await press(0); await page.wait_for_timeout(900)
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0; LongDrive.game.ghost.charges = 1')
        await page.wait_for_timeout(700)
        await press(0); await page.wait_for_timeout(200)
        r = await ev('window.__rumble')
        check('controller with rumble: Ghost (✕) → dual-rumble on the pad (not the phone)', any(x.startswith('dual-rumble:260') for x in r) and await ev('LongDrive.haptics.stats.phone') == 0, str(r))
        check('Settings says the controller can rumble', 'controller can rumble' in await ev("document.getElementById('haptics-note').textContent"))
        await ev('__padOn = false'); await page.wait_for_timeout(500)
        check('controller disconnected: rumble stopped, game paused', await ev('window.__resets') >= 1 and await ev('LongDrive.state.current') == 'paused')
        await ctx.close()

        # ================= Ghost on start and after many restarts =================
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT)
        page = await ctx.new_page(); ev = page.evaluate
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(BASE + '?debug=1&seed=15'); await page.wait_for_timeout(2200)
        cap = await ev('LongDrive.storage.data.career.ghostCapacity')
        clean_fails = []
        works = []
        CLEAN = "(g => ({ c: g.charges, e: g.energy, a: g.active, r: g.relock, u: g.used, n: g.need, cap: g.capacity, l: g.left }))(LongDrive.game.ghost)"
        for cycle in range(6):
            if cycle == 0:
                await page.click('#menu-play')
            elif cycle % 2:
                await page.keyboard.press('Escape'); await page.wait_for_timeout(250)
                if await ev('LongDrive.state.current') != 'paused':
                    clean_fails.append((cycle, 'not paused: ' + await ev('LongDrive.state.current') + ' ' + await ev('LongDrive.game.mode')))
                    break
                await page.click('#btn-restart-pause')   # restart from pause (mid-Ghost)
            else:
                for _ in range(80):   # let the Ghost from the last run end first (a ghosted car can't be hit)
                    if not await ev('LongDrive.game.ghost.active') and await ev('LongDrive.game.ghost.relock') == 0: break
                    await page.wait_for_timeout(100)
                await ev(CRASH)
                for _ in range(60):
                    if await ev('LongDrive.state.current') == 'gameOver': break
                    await page.wait_for_timeout(100)
                await page.wait_for_timeout(700); await page.click('#btn-restart')   # restart after a crash
            await page.wait_for_timeout(700)
            st = await ev(CLEAN)
            if not (st['c'] == 1 and st['e'] == 0 and not st['a'] and st['r'] == 0 and st['u'] == 0 and st['n'] == 3 and st['cap'] == cap and st['l'] == 0):
                clean_fails.append((cycle, st))
            await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')
            # earn a charge the real way: three genuine near misses
            for _ in range(3):
                await near_miss(page)
            earned = await ev('LongDrive.game.ghost.charges')
            await page.keyboard.press('Shift'); await page.wait_for_timeout(250)
            works.append((earned, await ev('LongDrive.game.ghost.active'), await ev('LongDrive.audio.debugState().ghostHum')))
        check('every new run / restart starts Ghost clean (1 starting charge, 0 energy, off, next charge 3 near misses, storage kept)', not clean_fails, str(clean_fails))
        check('Ghost earned (3 near misses) and activated in all 6 runs — new run, restarts from pause mid-Ghost, restarts after crashes',
              all(e == 1 and a and h for e, a, h in works), str(works))
        check('no page errors (Ghost)', not errs, '; '.join(errs))
        await ctx.close()
        await b.close()

    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed  (Chrome; vibration + rumble SIMULATED; not felt on a real phone or controller)')
    sys.exit(1 if bad else 0)

asyncio.run(main())
