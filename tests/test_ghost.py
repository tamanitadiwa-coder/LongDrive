# Browser tests (Chrome, emulated iPhone 15 viewport): GHOST earning, storage, activation, HUD,
# progression and persistence. Controller input is SIMULATED (fake standard gamepad).
import asyncio, json, sys
from playwright.async_api import async_playwright
import os, sys as _sys; _sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import ROOT, OUT, LAUNCH, BASE as _BASE

BASE = _BASE
SEEN = "window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'"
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
  lat: (g.player.lane - 1) * 3.6, len: 4.64, w: 1.62, z: g.dist + 14, prevZ: g.dist + 14, v: 5, threat: false, close: false, passed: false }); })()"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)
        ctx = await b.new_context(viewport={'width': 393, 'height': 852}, device_scale_factor=3, is_mobile=True, has_touch=True); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        page = await ctx.new_page(); ev = page.evaluate
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.add_init_script(SEEN); await page.add_init_script(FAKE_PAD)
        await page.goto(BASE + '?debug=1&seed=9'); await page.wait_for_timeout(1800)
        cdp = await ctx.new_cdp_session(page)
        gh = lambda: ev('[LongDrive.game.ghost.charges, LongDrive.game.ghost.capacity, LongDrive.game.ghost.energy, LongDrive.game.ghost.active]')
        label = lambda: ev("document.querySelector('.ghost-label').innerText.replace(/\\s+/g,' ').trim()")
        pips = lambda: ev("document.querySelectorAll('#ghost-energy i.on').length")
        popups = lambda: ev("[...document.querySelectorAll('.popup.go')].map(p => p.textContent)")
        async def tap_ghost():
            bx = await page.locator('#hud-ghost').bounding_box()
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': bx['x'] + 34, 'y': bx['y'] + 34}]})
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        async def near_miss():
            """A genuine near miss in the live game: car straight ahead, swerved 0.09 s before contact (test-timed)."""
            cid = await ev("""(() => { const g = LongDrive.game; const l = g.player.lane; const id = Math.random();
              g.traffic.cars.push({ id, type: 'hatch', color: 'blue', lane: l, lat: (l - 1) * 3.6, len: 4, w: 1.56,
                z: g.dist + 42, prevZ: g.dist + 42, v: 10, passed: false }); g.testDodge = { id, ttc: 0.09 }; return id; })()""")
            for _ in range(200):  # wait until the encounter has been judged
                if await ev(f"(()=>{{const c=LongDrive.game.traffic.cars.find(x=>x.id==={cid});return !c||(c.enc&&c.enc.done)}})()"): break
                await page.wait_for_timeout(20)
            await page.wait_for_timeout(120)

        # ---------- start of run ----------
        await page.keyboard.press('Space'); await page.wait_for_timeout(200)
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')
        check('new run: GHOST 1/1 (one starting charge), energy 0/3, button shown ready', await gh() == [1, 1, 0, False] and await label() == 'GHOST 1/1'
              and await pips() == 0 and await ev("document.getElementById('hud-ghost-wrap').dataset.state") == 'ready', await label())
        # the checks below test EARNING from empty storage: empty it without using it (requirement stays 3)
        await ev('LongDrive.game.ghost.charges = 0'); await page.wait_for_timeout(80)
        await tap_ghost(); await page.keyboard.press('ShiftLeft'); await ev('__set(4, true)'); await page.wait_for_timeout(80); await ev('__set(4, false)')
        check('no charge: button, Shift and L1 do nothing', await gh() == [0, 1, 0, False])
        bx = await page.locator('#hud-ghost').bounding_box()
        check('Ghost button: 68 px target, bottom-right, clear of the car', bx['width'] >= 60 and bx['x'] > 393 * 0.7 and bx['y'] > 852 * 0.75, str(bx))

        # ---------- earning through real near misses ----------
        nm0 = await ev('LongDrive.game.scoring.nearMisses')
        await near_miss()
        check('1st near miss → 1/3 (one segment lit)', await gh() == [0, 1, 1, False] and await pips() == 1, str(await gh()))
        await near_miss()
        check('2nd near miss → 2/3', await gh() == [0, 1, 2, False] and await pips() == 2, str(await gh()))
        await near_miss()
        g3 = await gh(); pp = await popups()
        check('3rd near miss → exactly one charge, meter reset to 0/3, "+1 GHOST" shown', g3 == [1, 1, 0, False] and await pips() == 0 and '+1 GHOST' in pp
              and await label() == 'GHOST 1/1', f'{g3} {pp}')
        check('each near miss scored once (3 near misses → 3 events)', await ev('LongDrive.game.scoring.nearMisses') == nm0 + 3)
        # ---------- full storage ----------
        for _ in range(3): await near_miss()
        g4 = await gh(); pp = await popups()
        check('storage full: 3 more near misses → still 1/1, meter back to 0/3, "GHOST FULL" shown', g4 == [1, 1, 0, False] and 'GHOST FULL' in pp, f'{g4} {pp}')
        await page.wait_for_timeout(300)
        dbg = await ev("document.getElementById('debug').textContent")
        line = [l for l in dbg.split('\n') if l.startswith('ghost ')]
        check('debug overlay shows charges, energy, earned, used, full', line and line[0].startswith('ghost 1/1  energy 0/3') and 'earned 1' in line[0] and 'full 1' in line[0], line[0] if line else dbg[:200])

        # ---------- activation ----------
        await tap_ghost(); await page.wait_for_timeout(80)
        check('touch: button activates and uses exactly one charge', await gh() == [0, 1, 0, True] and await label() == 'GHOST 0/1')
        await tap_ghost(); await page.keyboard.press('ShiftLeft'); await page.wait_for_timeout(50)
        check('while active: more presses do nothing', await gh() == [0, 1, 0, True])
        await ev(CRASH_CAR); await page.wait_for_timeout(1200)
        check('while active: driving through a car → no crash, no energy', await ev('LongDrive.game.mode') == 'run' and (await gh())[2] == 0)
        await page.wait_for_timeout(1500)
        check('Ghost expires after ~1.8 s', (await gh())[3] is False)
        # ---------- escalating requirement: 1 charge used → the next one needs 4 ----------
        await page.wait_for_timeout(400)
        check('after using a charge the meter shows 4 segments (next Ghost needs 4)', await ev('LongDrive.game.ghost.need') == 4 and
              await ev("document.querySelectorAll('#ghost-energy i').length") == 4 and await pips() == 0)
        for k in range(3): await near_miss()
        check('3 near misses → 3/4, still no charge', await gh() == [0, 1, 3, False] and await pips() == 3, str(await gh()))
        await near_miss()
        check('4th near miss → charge stored, meter reset to 0/4', await gh() == [1, 1, 0, False] and await pips() == 0 and
              await ev("document.querySelectorAll('#ghost-energy i').length") == 4)
        await tap_ghost(); await page.wait_for_timeout(2600)
        check('after the 2nd use the meter shows 5 segments (next Ghost needs 5)', await ev('LongDrive.game.ghost.need') == 5 and
              await ev("document.querySelectorAll('#ghost-energy i').length") == 5)
        # grant charges (debug) to test the other inputs; earning is covered above
        await ev('LongDrive.game.setGhostCapacity(3); LongDrive.game.ghost.charges = 3')
        await page.keyboard.down('ShiftLeft'); await page.wait_for_timeout(600); await page.keyboard.up('ShiftLeft')
        check('keyboard: Shift held → exactly one activation', await gh() == [2, 3, 0, True])
        await page.wait_for_timeout(2300)
        await ev('__set(4, true)'); await page.wait_for_timeout(1000); c = await gh(); await ev('__set(4, false)')
        check('controller L1 held 1 s → exactly one activation (simulated pad)', c == [1, 3, 0, True], str(c))
        await page.wait_for_timeout(2300)
        await page.keyboard.press('Escape'); await page.wait_for_timeout(100)
        await page.keyboard.press('ShiftLeft'); await ev('__set(4, true)'); await page.wait_for_timeout(80); await ev('__set(4, false)')
        check('paused: Shift / L1 do nothing, button hidden', await gh() == [1, 3, 0, False] and not await ev("document.getElementById('hud-ghost-wrap').classList.contains('on')"))
        await page.keyboard.press('Escape'); await page.wait_for_timeout(150)
        await ev(CRASH_CAR)
        for _ in range(60):
            if await ev("LongDrive.state.current") == 'gameOver': break
            await page.wait_for_timeout(50)
        check('collision without Ghost → game over, no energy from it', await ev("LongDrive.state.current") == 'gameOver' and (await gh())[2] == 0)
        await page.keyboard.press('ShiftLeft'); await page.wait_for_timeout(80)
        check('game over: Shift does nothing', not await ev('LongDrive.game.ghost.active'))
        await page.click('#btn-restart'); await page.wait_for_timeout(200)
        check('restart: back to the one starting charge, energy 0 (nothing carried over)', (await gh())[0] == 1 and (await gh())[2] == 0)
        check('no JavaScript errors', not errs, '; '.join(errs))
        await ctx.close()

        # ---------- storage progression + persistence ----------
        ctx = await b.new_context(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        page = await ctx.new_page(); ev = page.evaluate
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.add_init_script(SEEN)
        await page.goto(BASE + '?debug=1&seed=4'); await page.wait_for_timeout(1500)
        check('new player: storage 1, start screen says GHOST STORAGE 2 AT 10,000', await ev('LongDrive.storage.data.career.ghostCapacity') == 1
              and 'GHOST STORAGE 2 AT 10,000' in await ev("document.getElementById('start-career').textContent"))
        async def run_and_crash(seconds):
            await page.keyboard.press('Space'); await page.wait_for_timeout(150)
            await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')
            await page.wait_for_timeout(int(seconds * 1000)); await ev(CRASH_CAR)
            for _ in range(80):
                if await ev("LongDrive.state.current") == 'gameOver': break
                await page.wait_for_timeout(50)
            return await ev('LongDrive.lastResult')
        # a fresh device with an old save: edit storage with the game closed, history cleared too
        await page.goto(_BASE + 'manifest.webmanifest'); await page.wait_for_timeout(200)
        await ev("new Promise(r => { const q = indexedDB.deleteDatabase('longdrive'); q.onsuccess = q.onerror = () => r(0); })")
        await ev("localStorage.clear(); localStorage.setItem('longdrive.save', JSON.stringify({version:1, best:0, career:{score:9950, ghostCapacity:1, lastRunId:''}}))")
        await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(1500)
        r = await run_and_crash(2.2)
        car = await ev('LongDrive.storage.data.career')
        check('career score adds the finished run', car['score'] == 9950 + r['score'], f"{car['score']} = 9950 + {r['score']}")
        check('crossing 10,000 → storage 2, notice "GHOST STORAGE UPGRADED · 2"', car['ghostCapacity'] == 2 and r['unlocked']
              and (await ev("document.getElementById('over-unlock').textContent")).endswith('GHOST STORAGE UPGRADED · 2'), str([car['ghostCapacity'], r['unlocked']]) + ' ' + await ev("document.getElementById('over-unlock').textContent"))
        check('unlocking storage does NOT award a charge (still just the unused starting charge)', await ev('LongDrive.game.ghost.charges') == 1)
        before = await ev('JSON.stringify(LongDrive.storage.data.career) + LongDrive.storage.data.stats.runs')
        await ev('LongDrive.game.hooks.over(LongDrive.game.result)')
        check('same run reported twice → counted once', await ev('JSON.stringify(LongDrive.storage.data.career) + LongDrive.storage.data.stats.runs') == before)
        await page.reload(); await page.wait_for_timeout(1500)
        check('storage 2 + career survive reload', await ev('LongDrive.storage.data.career.ghostCapacity') == 2 and await ev('LongDrive.storage.data.career.score') == car['score'])
        await page.keyboard.press('Space'); await page.wait_for_timeout(150)
        check('next run: GHOST 1/2 (one starting charge, storage 2)', await ev('[LongDrive.game.ghost.charges, LongDrive.game.ghost.capacity, LongDrive.game.ghost.energy]') == [1, 2, 0]
              and await ev("document.querySelector('.ghost-label').innerText.replace(/\\s+/g,' ').trim()") == 'GHOST 1/2')
        sc = await ev('LongDrive.storage.data.career.score')
        await page.wait_for_timeout(800); await page.reload(); await page.wait_for_timeout(1500)
        check('reloading mid-run adds nothing to career', await ev('LongDrive.storage.data.career.score') == sc)
        await ev("(() => { const d = JSON.parse(localStorage.getItem('longdrive.save')); delete d._sum; d.career.score = 29950; localStorage.setItem('longdrive.save', JSON.stringify(d)); localStorage.setItem('longdrive.save.bak', JSON.stringify(d)); })()")
        await page.reload(); await page.wait_for_timeout(1500)
        r = await run_and_crash(2.2)
        check('crossing 30,000 → storage 3', await ev('LongDrive.storage.data.career.ghostCapacity') == 3 and r['unlocked'])
        await ev("(() => { const d = JSON.parse(localStorage.getItem('longdrive.save')); delete d._sum; d.career.score = 9e9; d.career.ghostCapacity = 9; localStorage.setItem('longdrive.save', JSON.stringify(d)); localStorage.setItem('longdrive.save.bak', JSON.stringify(d)); })()")
        await page.reload(); await page.wait_for_timeout(1500)
        check('tampered save (storage 9) is clamped to 3 on load', await ev('LongDrive.storage.data.career.ghostCapacity') == 3)
        await page.keyboard.press('Space'); await page.wait_for_timeout(150)
        check('and the run still starts with exactly one charge', await ev('[LongDrive.game.ghost.charges, LongDrive.game.ghost.capacity]') == [1, 3])
        # close the game first (leaving mid-run checkpoints the run, which rewrites the main copy)
        await page.goto(_BASE + 'manifest.webmanifest'); await page.wait_for_timeout(300)
        await ev("localStorage.removeItem('longdrive.save')"); await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(1500)
        check('main save deleted → storage restored from the backup copy', await ev('LongDrive.storage.data.career.ghostCapacity') == 3 and await ev('LongDrive.storage.restoredFromBackup'))
        # a different (older) player on a clean device: clear the quick copies AND the save history
        await ev("localStorage.clear(); new Promise(r => { const q = indexedDB.deleteDatabase('longdrive'); q.onsuccess = q.onerror = q.onblocked = () => r(0); })")
        await page.goto(_BASE + 'manifest.webmanifest'); await page.wait_for_timeout(300)   # same site, game closed
        await ev("new Promise(r => { const q = indexedDB.deleteDatabase('longdrive'); q.onsuccess = q.onerror = () => r(0); })")
        await ev("localStorage.clear(); localStorage.setItem('longdrive.save', JSON.stringify({version:1, best:300, career:{score:12000, phaseCapacity:2, lastRunId:'x'}}))")
        await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(1500)
        check('v0.2.3 save ("phaseCapacity": 2) migrates to Ghost storage 2', await ev('LongDrive.storage.data.career.ghostCapacity') == 2 and await ev('LongDrive.storage.data.career.score') == 12000)
        check('no JavaScript errors', not errs, '; '.join(errs))
        await b.close()
    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed  (Chrome, emulated iPhone viewport; controller SIMULATED)')
    sys.exit(1 if bad else 0)

asyncio.run(main())
