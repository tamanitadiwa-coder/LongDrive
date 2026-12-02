# Browser tests: saving and recovery (v0.5.1) — real IndexedDB + localStorage
# in Chrome. Simulates storage loss, damaged and interrupted writes, full
# storage, offline play, export/restore and a v0.5.0 save. Not an iPhone:
# Safari's storage eviction rules need checking on a device.
import asyncio, json, os, sys
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import OUT, LAUNCH, BASE

results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

INIT = "window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Saver_One'"
CRASH = """(() => { const g = LongDrive.game; g.trafficEnabled = false; g.traffic.cars.length = 0; const l = g.player.lane; const r = g.assets.vehicles.sedan.body;
  g.traffic.cars.push({ id: Math.random(), type: 'sedan', color: 'red', lane: l, lat: (l - 1) * 3.6, len: r.l, w: r.w, z: g.dist + 12, prevZ: g.dist + 12, v: 1, threat: false, close: false, passed: false }); })()"""
GENS = """(async () => { const db = await new Promise((res, rej) => { const q = indexedDB.open('longdrive', 1); q.onsuccess = () => res(q.result); q.onerror = rej; });
  const all = await new Promise((res) => { const r = db.transaction('saves').objectStore('saves').getAll(); r.onsuccess = () => res(r.result); }); db.close(); return all; })()"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)
        ctx = await b.new_context(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True, accept_downloads=True)
        await ctx.add_init_script(INIT)
        page = await ctx.new_page(); ev = page.evaluate
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(BASE + '?debug=1&seed=4'); await page.wait_for_timeout(2200)

        async def run_crash(sec=1.5):
            await page.keyboard.press('Space'); await page.wait_for_timeout(int(sec * 1000))
            await ev(CRASH)
            for _ in range(60):
                if await ev('LongDrive.state.current') == 'gameOver': break
                await page.wait_for_timeout(100)
            await page.wait_for_timeout(400)

        # ---- saving + feedback
        await run_crash(2.0)
        line = await ev("document.getElementById('over-save').textContent")
        check('game over: "Progress saved" shown only once the write was verified', line == 'Progress saved' and await ev('LongDrive.storage.status.verifiedWrites') >= 1, line)
        st = await ev('LongDrive.storage.status')
        check('save history (IndexedDB) in use', st['idb'] == 'ok', st['idb'])
        for i in range(7):
            await page.keyboard.press('Enter'); await page.wait_for_timeout(700); await ev(CRASH)
            for _ in range(60):
                if await ev('LongDrive.state.current') == 'gameOver': break
                await page.wait_for_timeout(100)
        await ev('LongDrive.storage.flush()')
        gens = await ev(GENS)
        check('several save generations kept (and old ones pruned)', 2 <= len(gens) <= 6, f'{len(gens)} generations')
        check('every generation carries a checksum of its own text', all(len(g['sum']) == 8 for g in gens))
        best, runs, dist, handle = await ev('[LongDrive.storage.data.best, LongDrive.storage.data.stats.runs, LongDrive.storage.data.career.distance, LongDrive.storage.data.player.handle]')
        check('runs, distance and identity recorded', runs == 8 and dist > 0 and handle == 'Saver_One', f'{runs} runs, {dist} m')

        # ---- storage loss (Safari-style: the quick copies vanish)
        await ev("localStorage.removeItem('longdrive.save'); localStorage.removeItem('longdrive.save.bak')")
        await page.reload(); await page.wait_for_timeout(2200)
        d = await ev('LongDrive.storage.data')
        check('quick copies lost → everything recovered from the save history', d['stats']['runs'] == runs and d['career']['distance'] == dist and d['player']['handle'] == handle
              and await ev('LongDrive.storage.restoredFrom') == 'history', f"{d['stats']['runs']} runs")
        check('…and the player is not asked for a name again', not await ev("document.getElementById('scr-welcome').classList.contains('on')"))
        check('…recovered state written back to the quick copy', await ev("(localStorage.getItem('longdrive.save') || '').includes('Saver_One')"))

        # ---- damaged newest generation is skipped
        await ev("""(async () => { const db = await new Promise((res) => { const q = indexedDB.open('longdrive', 1); q.onsuccess = () => res(q.result); });
          const st = db.transaction('saves', 'readwrite').objectStore('saves'); const all = await new Promise((r) => { const q = st.getAll(); q.onsuccess = () => r(q.result); });
          const last = all.sort((a, b) => b.gen - a.gen)[0]; last.text = last.text.replace('"runs":', '"runs":9');
          await new Promise((r) => { const tx = db.transaction('saves', 'readwrite'); tx.objectStore('saves').put(last); tx.oncomplete = r; }); db.close(); })()""")
        await ev("localStorage.removeItem('longdrive.save'); localStorage.removeItem('longdrive.save.bak')")
        await page.reload(); await page.wait_for_timeout(2200)
        d = await ev('LongDrive.storage.data')
        check('a damaged (checksum-mismatch) history record is never loaded; an older valid one is', d['stats']['runs'] < 90 and d['stats']['runs'] >= runs - 1 and d['player']['handle'] == handle, f"{d['stats']['runs']} runs")

        # ---- interrupted write in the quick copy (half a file)
        txt = await ev("localStorage.getItem('longdrive.save')")
        await ev(f"localStorage.setItem('longdrive.save', {json.dumps(txt[:len(txt)//2])})")
        await page.reload(); await page.wait_for_timeout(2200)
        check('interrupted write → good copy used; damaged text parked, not overwritten silently', await ev('LongDrive.storage.data.player.handle') == handle
              and await ev("localStorage.getItem('longdrive.save.unreadable') !== null"))

        # ---- export (download) → restore on a different "phone"
        await page.click('#menu-settings'); await page.wait_for_timeout(300)
        async with page.expect_download() as dl:
            await page.click('#pg-export')
        path = os.path.join(OUT, 'progress-export.json')
        await (await dl.value).save_as(path)
        exp = json.load(open(path))
        check('Export: a LongDrive progress file with the driver, checksum and sound settings', exp['app'] == 'LongDrive' and exp['handle'] == handle and len(exp['sum']) == 8 and 'save' in exp,
              (await dl.value).suggested_filename)
        await page.click('#snd-done')
        best_now, runs_now = await ev('[LongDrive.storage.data.best, LongDrive.storage.data.stats.runs]')

        ctx2 = await b.new_context(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
        await ctx2.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true")
        pg = await ctx2.new_page(); e2 = pg.evaluate
        await pg.goto(BASE + '?debug=1'); await pg.wait_for_timeout(2200)
        await pg.fill('#wel-input', 'Temp_Name'); await pg.click('#wel-confirm'); await pg.wait_for_timeout(400)
        await pg.click('#menu-settings'); await pg.wait_for_timeout(200)
        await pg.set_input_files('#pg-file', path); await pg.wait_for_timeout(500)
        q = await e2("document.getElementById('cf-title').textContent")
        check('Restore asks first (shows whose progress, keeps a copy of the current)', q == 'Restore this progress?' and handle in await e2("document.getElementById('cf-text').textContent"))
        await pg.click('#cf-no'); await pg.wait_for_timeout(200)
        check('…Cancel changes nothing', await e2('LongDrive.storage.data.player.handle') == 'Temp_Name')
        await pg.set_input_files('#pg-file', path); await pg.wait_for_timeout(400)
        await pg.click('#cf-yes'); await pg.wait_for_timeout(2600)
        d = await e2('LongDrive.storage.data')
        check('…Restore brings back driver, runs, best and distance (page restarts with it)', d['player']['handle'] == handle and d['stats']['runs'] == runs_now and d['best'] == best_now)
        check('…the progress it replaced is kept', await e2("(localStorage.getItem('longdrive.save.before-restore') || '').includes('Temp_Name')"))
        bad_path = os.path.join(OUT, 'not-progress.json'); open(bad_path, 'w').write('{"hello": 1}')
        await pg.click('#menu-settings'); await pg.set_input_files('#pg-file', bad_path); await pg.wait_for_timeout(400)
        check('a file that isn’t LongDrive progress is refused', await e2('LongDrive.storage.data.player.handle') == handle and not await e2("document.getElementById('scr-confirm').classList.contains('on')"))
        await ctx2.close()

        # ---- storage failure: nothing can be written
        ctx3 = await b.new_context(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
        await ctx3.add_init_script(INIT)
        pg = await ctx3.new_page(); e3 = pg.evaluate
        await pg.goto(BASE + '?debug=1&seed=4'); await pg.wait_for_timeout(2200)
        await e3("""(() => { const real = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('longdrive.save')) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); };
          IDBObjectStore.prototype.put = function () { throw new DOMException('full', 'QuotaExceededError'); }; })()""")
        await pg.keyboard.press('Space'); await pg.wait_for_timeout(1200); await e3(CRASH)
        for _ in range(60):
            if await e3('LongDrive.state.current') == 'gameOver': break
            await pg.wait_for_timeout(100)
        await pg.wait_for_timeout(600)
        line = await e3("document.getElementById('over-save').textContent")
        check('storage full/unavailable: game over says "Unable to save" (never "saved")', line.startswith('Unable to save') and await e3('LongDrive.storage.status.state') == 'failed', line)
        check('…and the game keeps running', await e3('LongDrive.state.current') == 'gameOver')
        await ctx3.close()

        # ---- offline: play + save with no network (service worker installed)
        ctx4 = await b.new_context(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
        await ctx4.add_init_script(INIT)
        pg = await ctx4.new_page(); e4 = pg.evaluate
        await pg.goto(BASE + '?sw=1&debug=1&seed=4'); await e4('navigator.serviceWorker.ready.then(() => 0)'); await pg.wait_for_timeout(800)
        await pg.reload(); await pg.wait_for_timeout(2000)
        await ctx4.set_offline(True)
        await pg.reload(); await pg.wait_for_timeout(2500)
        check('offline: the game loads from this device', await e4('LongDrive.state.current') == 'ready' and await e4('navigator.onLine') is False)
        await pg.keyboard.press('Space'); await pg.wait_for_timeout(1500); await e4(CRASH)
        for _ in range(60):
            if await e4('LongDrive.state.current') == 'gameOver': break
            await pg.wait_for_timeout(100)
        await pg.wait_for_timeout(500)
        r0 = await e4('LongDrive.storage.data.stats.runs')
        check('offline: run recorded and verified saved', r0 >= 1 and await e4("document.getElementById('over-save').textContent") == 'Progress saved')
        await pg.reload(); await pg.wait_for_timeout(2500)
        check('offline: still there after a relaunch, same driver', await e4('LongDrive.storage.data.stats.runs') == r0 and await e4('LongDrive.storage.data.player.handle') == 'Saver_One')
        await ctx4.set_offline(False)
        await ctx4.close()

        # ---- a real v0.5.0 player opening v0.5.1
        V2 = {'version': 2, 'best': 5100, 'settings': {'sound': True}, 'stats': {'runs': 44, 'nearMisses': 60, 'bestCombo': 7},
              'career': {'score': 81000, 'ghostCapacity': 3, 'lastRunId': 'x1', 'distance': 66000, 'distanceEstimated': False},
              'garage': {'selected': 'veloce', 'owned': {'coupe': True, 'veloce': True, 'furia': True}, 'paint': {'coupe': 'white', 'veloce': 'ice', 'furia': 'black'}}}
        ctx5 = await b.new_context(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
        await ctx5.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true; if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('longdrive.save', %s); localStorage.setItem('longdrive.save.bak', %s); localStorage.setItem('longdrive.audio', '{\"sfx\":0.6,\"music\":0.4,\"muted\":false}'); }" % (json.dumps(json.dumps(V2)), json.dumps(json.dumps(V2))))
        pg = await ctx5.new_page(); e5 = pg.evaluate
        await pg.goto(BASE + '?debug=1'); await pg.wait_for_timeout(2200)
        d = await e5('LongDrive.storage.data')
        check('v0.5.0 save: all progress kept (best, runs, distance, 3 cars, selection, paint, Ghost storage)', d['best'] == 5100 and d['stats']['runs'] == 44 and d['career']['distance'] == 66000
              and d['garage']['owned']['furia'] and d['garage']['selected'] == 'veloce' and d['career']['ghostCapacity'] == 3 and await e5('LongDrive.storage.migratedFrom') == 2)
        check('…original kept under .v2; existing player is asked for a name once', await e5("localStorage.getItem('longdrive.save.v2')") == json.dumps(V2)
              and await e5("document.getElementById('scr-welcome').classList.contains('on')"))
        await pg.fill('#wel-input', 'Veteran'); await pg.click('#wel-confirm'); await pg.wait_for_timeout(400)
        await pg.reload(); await pg.wait_for_timeout(2200)
        d = await e5('LongDrive.storage.data')
        check('…after naming: name attached to the same progress, survives relaunch', d['player']['handle'] == 'Veteran' and d['best'] == 5100 and d['career']['distance'] == 66000)
        check('…sound on/off choices carried over from the old settings', (await e5('LongDrive.audio.settings'))['musicOn'] is True)
        await ctx5.close()

        # ---- everything survives closing and reopening the browser (persistent profile)
        import tempfile
        prof = tempfile.mkdtemp(prefix='ld-prof-')
        PV = dict(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
        pc = await p.chromium.launch_persistent_context(prof, **LAUNCH, **PV)
        await pc.add_init_script(INIT)
        pg = pc.pages[0] if pc.pages else await pc.new_page(); e6 = pg.evaluate
        await pg.goto(BASE + '?debug=1&seed=4'); await pg.wait_for_timeout(2200)
        await e6("""(() => { const s = LongDrive.storage;
          s.recordRun(4200, { runId: 'big-1', distance: 21000, nearMisses: 9, bestCombo: 4 });
          s.unlockByDistance(); s.selectCar('veloce'); s.setPaint('veloce', 'glacier'); s.setPaint('coupe', 'graphite');
          s.raiseGhostCapacity(2, 3);
          LongDrive.audio.setVolume('music', 0.6); LongDrive.audio.setVolume('engine', 0.4); LongDrive.audio.setMusicOn(false); LongDrive.audio.setSfxOn(true); })()""")
        await e6('LongDrive.storage.flush()')
        want = await e6('JSON.parse(JSON.stringify(LongDrive.storage.data))')
        await pc.close()
        pc = await p.chromium.launch_persistent_context(prof, **LAUNCH, **PV)
        pg = pc.pages[0] if pc.pages else await pc.new_page(); e6 = pg.evaluate
        await pg.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true")
        await pg.goto(BASE + '?debug=1'); await pg.wait_for_timeout(2200)
        got = await e6('LongDrive.storage.data')
        ga = await e6('LongDrive.audio.settings')
        check('browser reopened: driver, distance, unlocked car, selected car, paints, best, records, runs, Ghost storage all intact',
              got['player']['handle'] == want['player']['handle'] and got['career']['distance'] == want['career']['distance'] and got['garage']['owned']['veloce']
              and got['garage']['selected'] == 'veloce' and got['garage']['paint']['veloce'] == 'glacier' and got['garage']['paint']['coupe'] == 'graphite'
              and got['best'] == want['best'] and got['records'] == want['records'] and got['stats']['runs'] == want['stats']['runs'] and got['career']['ghostCapacity'] == want['career']['ghostCapacity'])
        check('…sound settings intact (volumes, music off)', ga['music'] == 0.6 and ga['engine'] == 0.4 and ga['musicOn'] is False and ga['sfxOn'] is True)
        check('…not asked for a name again', not await e6("document.getElementById('scr-welcome').classList.contains('on')"))

        # ---- settings lost with the quick copies come back from the save history
        await e6("['longdrive.save', 'longdrive.save.bak', 'longdrive.audio'].forEach((k) => localStorage.removeItem(k))")
        await pg.reload(); await pg.wait_for_timeout(2200)
        ga = await e6('LongDrive.audio.settings')
        check('quick copies + sound settings wiped → progress AND sound settings restored from the history',
              (await e6('LongDrive.storage.data.career.distance')) == want['career']['distance'] and ga['music'] == 0.6 and ga['musicOn'] is False
              and await e6('LongDrive.storage.restoredPrefs.includes("longdrive.audio")'), str(ga))

        # ---- the phone closes the game in the middle of a run
        d0 = await e6('LongDrive.storage.data.career.distance')
        r0 = await e6('LongDrive.storage.data.stats.runs')
        await pg.click('#menu-play'); await pg.wait_for_timeout(300)
        await e6('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')
        await pg.wait_for_timeout(3000)
        await e6("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange'))")
        ran = await e6('Math.floor(LongDrive.game.dist - LongDrive.game.runStartDist)')
        op = await e6('LongDrive.storage.data.career.openRun')
        check('going to the background mid-run: run checkpointed and game paused', op.endswith('|' + str(ran)) and await e6('LongDrive.state.current') == 'paused', op)
        await e6('LongDrive.storage.flush()')
        await pc.close()   # killed: no game over, no exit handler
        pc = await p.chromium.launch_persistent_context(prof, **LAUNCH, **PV)
        pg = pc.pages[0] if pc.pages else await pc.new_page(); e6 = pg.evaluate
        await pg.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true")
        await pg.goto(BASE + '?debug=1'); await pg.wait_for_timeout(3400)
        got = await e6('LongDrive.storage.data')
        check('reopened after the kill: that run’s distance still counts — once, not as a finished run',
              got['career']['distance'] == d0 + ran and got['stats']['runs'] == r0 and got['career']['openRun'] == '', f'+{ran} m')
        check('…and the player is told', 'interrupted' in await e6("document.getElementById('hud-toast').textContent"))
        await pg.reload(); await pg.wait_for_timeout(2000)
        check('…no double credit on the next launch', (await e6('LongDrive.storage.data.career.distance')) == d0 + ran)

        # ---- unreadable save, no backup anywhere → clear message, nothing overwritten
        await e6("localStorage.setItem('longdrive.save', '{broken'); localStorage.setItem('longdrive.save.bak', '{broken')")
        await pg.goto(BASE + 'manifest.webmanifest'); await pg.wait_for_timeout(300)
        await e6("new Promise(r => { const q = indexedDB.deleteDatabase('longdrive'); q.onsuccess = q.onerror = () => r(0); })")
        await pg.goto(BASE + '?debug=1'); await pg.wait_for_timeout(2400)
        check('nothing readable at all: a clear message (restore a file / continue), original kept', await e6("document.getElementById('scr-confirm').classList.contains('on')")
              and 'couldn’t be read' in await e6("document.getElementById('cf-title').textContent") and await e6("localStorage.getItem('longdrive.save.unreadable')") is not None)
        await pg.screenshot(path=os.path.join(OUT, 'saves-unreadable.png'))
        await pg.click('#cf-no'); await pg.wait_for_timeout(400)
        check('…Continue: the game goes on (asks for a name, as on a fresh device)', await e6("document.getElementById('scr-welcome').classList.contains('on')"))
        await pc.close()

        check('no page errors', not errs, '; '.join(errs))
        await b.close()

    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed  (Chrome IndexedDB/localStorage; not Safari on an iPhone)')
    sys.exit(1 if bad else 0)

asyncio.run(main())
