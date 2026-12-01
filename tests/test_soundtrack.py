# Browser tests: Stage 2.6 soundtrack (continuous music player, shuffle bag,
# moods, mixer channels, offline caching). Chrome (real AAC decoding) with an
# emulated iPhone viewport. This checks the PLAYER's behaviour — which song is
# loaded, whether it keeps going, how many players run, what is saved — not
# how it sounds on an iPhone speaker, which needs a physical device.
import asyncio, json, os, sys
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import OUT, LAUNCH, BASE

results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

NO_SPLASH = "window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'"
ADD_CAR = """((type, laneOff, dz, v) => { const g = LongDrive.game; const l = Math.max(0, Math.min(2, g.player.lane + laneOff)); const id = Math.random();
  const r = g.assets.vehicles[type].body; g.traffic.cars.push({ id, type, color: 'red', lane: l, lat: (l - 1) * 3.6, len: r.l, w: r.w,
  z: g.dist + dz, prevZ: g.dist + dz, v, threat: false, close: false, passed: false }); return id; })"""
IDS = ['long-drive', 'ghost-mode', 'after-dark']

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)
        ctx = await b.new_context(viewport={'width': 393, 'height': 852}, device_scale_factor=2, is_mobile=True, has_touch=True); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        page = await ctx.new_page(); ev = page.evaluate
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.add_init_script(NO_SPLASH)
        # a returning player: the offline service worker is installed and in control
        await page.goto(BASE + '?sw=1&debug=1&seed=3')
        await ev("navigator.serviceWorker.ready.then(() => 0)"); await page.wait_for_timeout(500)
        music_reqs = []
        page.on('request', lambda r: '/assets/music/' in r.url and music_reqs.append(r.url.split('/')[-1].split('?')[0]))
        await page.reload(); await page.wait_for_timeout(2500)
        check('service worker controls the page (offline install done)', await ev('!!navigator.serviceWorker.controller'))
        M = lambda: ev('LongDrive.audio.music.debug()')
        # sample the player continuously: max players at once, and every (id, position) pair
        await ev("""window.__mon = { maxPlaying: 0, maxOutsideXfade: 0, samples: [] };
          setInterval(() => { const d = LongDrive.audio.music.debug(); const m = window.__mon;
            m.maxPlaying = Math.max(m.maxPlaying, d.elementsPlaying);
            if (!d.crossing) m.maxOutsideXfade = Math.max(m.maxOutsideXfade, d.elementsPlaying);
            m.samples.push([d.id, d.pos, d.crossing, LongDrive.state.current]); }, 100); 0""")

        # 1. open
        d = await M()
        bag0 = (await ev("JSON.parse(localStorage.getItem('longdrive.music') || '{}')")).get('bag', [])  # songs left in the current bag
        check('1 open: no music before the first tap (autoplay rules), nothing downloaded yet', not d['started'] and d['elementsPlaying'] == 0 and not music_reqs)
        await page.click('#menu-settings'); await page.click('#snd-done')   # first gesture: on the menu, not a run
        await page.wait_for_timeout(2500)
        d = await M(); first = d['id']
        check('…first permitted tap starts ONE song from the soundtrack', d['started'] and d['playing'] and first in IDS and d['elementsPlaying'] == 1, f"{first} @ {d['pos']:.1f}s")
        check('…only that song is fetched (the soundtrack is not downloaded up front)', set(music_reqs) == {first + '.m4a'}, str(sorted(set(music_reqs))))

        # 2. menu mood
        check('2 menu: song plays at the menu level', d['mood'] > 0.9, f"mood {d['mood']}")

        # 3. garage
        p0 = d['pos']
        await page.click('#menu-garage'); await page.wait_for_timeout(1200)
        d = await M()
        check('3 garage: same song keeps playing, not restarted', d['id'] == first and d['playing'] and d['pos'] > p0, f"{p0:.1f} → {d['pos']:.1f}")
        await page.keyboard.press('Escape'); await page.wait_for_timeout(400)

        # 4. start run
        p0 = (await M())['pos']
        await page.click('#menu-play'); await page.wait_for_timeout(1500)
        d = await M()
        check('4 run start: same song continues, steps back to the driving level', await ev('LongDrive.state.current') == 'playing' and d['id'] == first and d['pos'] > p0 and d['mood'] < 0.85,
              f"mood {d['mood']}")

        # 5. crash
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')
        p0 = (await M())['pos']
        await ev(f"{ADD_CAR}('sedan', 0, 12, 1)")
        await page.wait_for_timeout(450)
        d = await M()
        check('5 crash: song continues under the crash (brief dip, no stop/restart)', d['id'] == first and d['playing'] and d['pos'] > p0 and d['duck'] < 0.9, f"duck {d['duck']}")

        # 6. game over
        for _ in range(40):
            if await ev('LongDrive.state.current') == 'gameOver': break
            await page.wait_for_timeout(100)
        await page.wait_for_timeout(1800)
        d = await M()
        check('6 game over: same song, back up to the menu level, dip recovered', await ev('LongDrive.state.current') == 'gameOver' and d['id'] == first and d['playing'] and d['mood'] > 0.85 and d['duck'] > 0.9,
              f"mood {d['mood']} duck {d['duck']}")

        # 7. restart
        p0 = d['pos']
        await page.click('#btn-restart'); await page.wait_for_timeout(1000)
        d = await M()
        check('7 restart: same song carries on', await ev('LongDrive.state.current') == 'playing' and d['id'] == first and d['pos'] > p0)

        # 8. return to menu (pause → restart path ends a run; game over → Menu)
        await ev(f"{ADD_CAR}('sedan', 0, 12, 1)")
        for _ in range(40):
            if await ev('LongDrive.state.current') == 'gameOver': break
            await page.wait_for_timeout(100)
        await page.wait_for_timeout(700)
        p0 = (await M())['pos']
        await page.click('#btn-menu-over'); await page.wait_for_timeout(800)
        d = await M()
        check('8 back to the menu: same song carries on', await ev('LongDrive.state.current') == 'ready' and d['id'] == first and d['pos'] > p0)

        # 9. settings
        p0 = d['pos']
        await page.click('#menu-settings'); await page.wait_for_timeout(1200)
        d = await M()
        np_title = await ev("document.getElementById('np-title').textContent")
        titles = {t['id']: t['title'] for t in await ev('LongDrive.CONFIG.music.tracks')}
        check('9 settings: same song; panel shows its title, progress and the next song', d['id'] == first and d['pos'] > p0 and np_title == titles[first]
              and await ev("document.getElementById('np-next').textContent") == 'Next · ' + titles[d['nextId']]
              and float(await ev("getComputedStyle(document.getElementById('np-prog')).transform.split('(')[1].split(',')[0]")) > 0,
              np_title + ' · ' + await ev("document.getElementById('np-time').textContent") + ' · ' + await ev("document.getElementById('np-next').textContent"))
        await page.screenshot(path=os.path.join(OUT, 'soundtrack-panel.png'))

        # 10. skip
        want = d['nextId']
        await page.click('#np-skip'); await page.wait_for_timeout(300)
        d = await M()
        check('10 skip: crossfades to the next song in the bag', d['id'] == want and d['crossing'], f"{first} → {d['id']}")
        await page.wait_for_timeout(1200)
        d = await M()
        check('…after the crossfade only one song is playing', d['elementsPlaying'] == 1 and not d['crossing'] and d['playing'], str(d['players']))

        # 11. all three before any repeat (natural song ends, sped up by seeking near the end)
        for _ in range(5):
            await ev('LongDrive.audio.musicPlayer._seekToEnd(3.2)')
            cur = (await M())['id']
            for _ in range(60):
                await page.wait_for_timeout(100)
                if (await M())['id'] != cur: break
            await page.wait_for_timeout(2900)
        d = await M()
        seq = d['startedTracks']
        # the session continues the saved bag (an earlier launch may have played part of it), then full bags of three
        k = len(bag0) if bag0 else 0
        bags = [seq[k:k + 3], seq[k + 3:k + 6]] if k else [seq[0:3], seq[3:6]]
        check('11 shuffle bag: every song plays once before any repeats', (not k or sorted(seq[:k]) == sorted(bag0)) and all(sorted(bg) == sorted(IDS) for bg in bags if len(bg) == 3) and len(bags[0]) == 3,
              f"saved bag {bag0} · " + ' → '.join(seq))
        check('…and a song never follows itself', all(a != b for a, b in zip(seq, seq[1:])))
        check('…songs end into the next with a crossfade (no gap, no silence)', d['crossfades'] >= 5 and d['playing'], f"{d['crossfades']} crossfades")

        # 15 + 16 (collected while doing all of the above)
        mon = await ev('window.__mon')
        check('15 never two players at once outside a crossfade; never more than two during one', mon['maxOutsideXfade'] <= 1 and mon['maxPlaying'] <= 2,
              f"outside {mon['maxOutsideXfade']}, max {mon['maxPlaying']}")
        # position must only go forward while the song id is unchanged (=> no restart on any screen change)
        restarts = 0; screens = set()
        for (i1, p1, x1, s1), (i2, p2, x2, s2) in zip(mon['samples'], mon['samples'][1:]):
            screens.add(s2)
            if i1 and i1 == i2 and p2 + 0.25 < p1: restarts += 1
        check('16 no song restarts on screen changes (menu, garage, run, crash, game over, restart, settings)', restarts == 0 and {'ready', 'playing', 'gameOver'} <= screens,
              f"{len(mon['samples'])} samples over {sorted(screens)}")

        # 13. music OFF / ON
        d = await M(); id_on, pos_on = d['id'], d['pos']
        await page.click('#np-onoff'); await page.wait_for_timeout(800)
        d = await M()
        check('13 Music OFF: song pauses, nothing plays, setting saved', not d['playing'] and d['elementsPlaying'] == 0
              and json.loads(await ev("localStorage.getItem('longdrive.audio')"))['musicOn'] is False
              and await ev("document.querySelector('#scr-start [data-np]').classList.contains('off')"))
        await page.wait_for_timeout(600)
        await page.click('#np-onoff'); await page.wait_for_timeout(900)
        d = await M()
        check('…Music ON: the same song continues from where it was', d['playing'] and d['id'] == id_on and d['pos'] >= pos_on - 0.1, f"{pos_on:.1f} → {d['pos']:.1f}")

        # 14. separate volumes
        before = await ev('LongDrive.audio.debugState().busTarget')
        changed = {}
        for ch, val in [('music', 50), ('engine', 20), ('road', 90), ('fx', 10), ('ui', 0)]:
            await page.fill(f'#snd-{ch}', str(val)); await page.dispatch_event(f'#snd-{ch}', 'input')
            after = await ev('LongDrive.audio.debugState().busTarget')
            changed[ch] = sorted(k for k in after if abs(after[k] - before[k]) > 1e-6)
            before = after
        saved = json.loads(await ev("localStorage.getItem('longdrive.audio')"))
        check('14 five separate volumes: each slider moves only its own channel, all saved', all(changed[c] == [c] for c in changed)
              and [saved[c] for c in ('music', 'engine', 'road', 'fx', 'ui')] == [0.5, 0.2, 0.9, 0.1, 0], str(changed))
        await page.click('#snd-sfxon'); await page.wait_for_timeout(200)
        t = await ev('LongDrive.audio.debugState().busTarget')
        check('…Effects OFF silences every effect but not the music', t['sfx'] == 0 and t['music'] > 0 and (await M())['playing'])
        await page.click('#snd-sfxon')
        for ch, val in [('music', 30), ('engine', 75), ('road', 55), ('fx', 75), ('ui', 50)]:
            await page.fill(f'#snd-{ch}', str(val)); await page.dispatch_event(f'#snd-{ch}', 'input')
        await page.click('#snd-done')

        # backgrounding
        d = await M(); id_bg = d['id']
        await ev("""Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange'));""")
        await page.wait_for_timeout(500)
        d = await M(); pos_bg = d['pos']
        check('app in background: the song pauses in place', d['elementsPlaying'] == 0)
        await page.wait_for_timeout(800)
        await ev("""Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange'));""")
        await page.wait_for_timeout(800)
        d = await M()
        check('…back in front: the same song continues from the same spot', d['playing'] and d['id'] == id_bg and pos_bg - 0.1 <= d['pos'] < pos_bg + 2, f"{pos_bg:.1f} → {d['pos']:.1f}")

        # offline caching of songs (service worker)
        cached = await ev("""(async () => { const c = await caches.open('longdrive-music-m1'); return (await c.keys()).map(r => r.url.split('/').pop()); })()""")
        played = set(seq)
        check('songs that played are cached for offline use (and only those)', set(x.replace('.m4a', '') for x in cached) == played | {first}, str(cached))
        rng = await ev("""(async () => { const r = await fetch('assets/music/%s.m4a?v=m1', { headers: { Range: 'bytes=100-199' } });
            return [r.status, r.headers.get('Content-Range'), (await r.arrayBuffer()).byteLength]; })()""" % first)
        check('…the cache answers byte-range requests (Safari needs 206 responses)', rng[0] == 206 and rng[2] == 100 and rng[1].startswith('bytes 100-199/'), str(rng))

        # 12. close and reopen
        st = json.loads(await ev("localStorage.getItem('longdrive.music')"))
        last = st['last']
        await page.close()
        page = await ctx.new_page(); ev = page.evaluate
        page.on('pageerror', lambda e: errs.append(str(e)))
        await page.add_init_script(NO_SPLASH)
        await page.goto(BASE + '?sw=1&debug=1'); await page.wait_for_timeout(2500)
        d0 = await ev('LongDrive.audio.music.debug()')
        await page.click('#menu-settings'); await page.wait_for_timeout(2000)
        d = await ev('LongDrive.audio.music.debug()')
        check('12 reopen: shuffle position and last song remembered; opens with a DIFFERENT song (the next in the saved bag)', d0['store']['last'] == last and d['id'] != last and d['playing']
              and (d['id'] == st['bag'][0] if st['bag'] else True), f"last {last} → opens {d['id']}, saved bag {st['bag']}")
        check('…volumes and switches restored', (await ev('LongDrive.audio.settings'))['music'] == 0.3)

        # mix check at default volumes: music under a driving engine, nothing clips
        await page.click('#snd-done'); await page.click('#menu-play'); await page.wait_for_timeout(500)
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.runTime = 120')
        await page.wait_for_timeout(1500)
        await ev("window.__mm = LongDrive.audio.meter('music'); window.__ms = LongDrive.audio.meter('sfx'); window.__mo = LongDrive.audio.meter(); 0")
        await page.wait_for_timeout(3000)
        mm, ms, mo = await ev('[window.__mm.stop(), window.__ms.stop(), window.__mo.stop()]')
        import math
        avg = lambda m: sum(m['rms']) / max(1, len(m['rms']))
        db = lambda v: 20 * math.log10(max(v, 1e-9))
        check('default mix while driving: music audible but under the car sounds, output never clips',
              0.004 < avg(mm) < avg(ms) and mo['peak'] < 1.0, f"music {db(avg(mm)):.1f} dBFS · effects/engine {db(avg(ms)):.1f} dBFS · output peak {mo['peak']:.2f}")
        check('no page errors', not errs, '; '.join(errs))
        await b.close()

    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed  (Chrome; not a physical iPhone)')
    sys.exit(1 if bad else 0)

asyncio.run(main())
