# Browser tests: sound system (Stage 2.2, mixer updated in 2.6) (Chrome, Web Audio, emulated iPhone viewport).
# These check the audio ENGINE's behaviour (what is started, stopped, faded,
# limited and how loud the mixed output is) — not how it sounds on a real
# iPhone speaker, which needs a physical device.
import asyncio, json, os, sys
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import OUT, LAUNCH, BASE, ROOT
N_SOUNDS = len(json.load(open(os.path.join(ROOT, 'assets/audio/audio.json')))['sounds'])

results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

NO_SPLASH = "window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'"
ADD_CAR = """((type, laneOff, dz, v) => { const g = LongDrive.game; const l = Math.max(0, Math.min(2, g.player.lane + laneOff)); const id = Math.random();
  const r = g.assets.vehicles[type].body; g.traffic.cars.push({ id, type, color: 'red', lane: l, lat: (l - 1) * 3.6, len: r.l, w: r.w,
  z: g.dist + dz, prevZ: g.dist + dz, v, threat: false, close: false, passed: false }); return id; })"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)
        ctx = await b.new_context(viewport={'width': 393, 'height': 852}, device_scale_factor=3, is_mobile=True, has_touch=True); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        page = await ctx.new_page(); ev = page.evaluate
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.add_init_script(NO_SPLASH)
        await page.goto(BASE + '?debug=1&seed=5'); await page.wait_for_timeout(2500)
        A = lambda: ev('LongDrive.audio.debugState()')
        cdp = await ctx.new_cdp_session(page)
        async def tap(x, y):
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
            await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})

        # ---------- before any gesture ----------
        s = await A()
        check(f'all {N_SOUNDS} sounds load and decode from local files', s['ready'] and s['buffers'] == N_SOUNDS and s['stats']['decodeErrors'] == 0, f"{s['buffers']} buffers")
        played_before = await ev("(() => { const d = LongDrive.audio.debugState(); LongDrive.audio.play('uiSelect'); LongDrive.audio.nearMiss(1, 1); return LongDrive.audio.debugState().voices; })()")
        check('nothing plays before the first touch/key (iOS rule)', not s['unlocked'] and played_before == 0 and not s['music'] and not s['engineOn'],
              f"ctx {s['ctx']}, unlocked {s['unlocked']}")

        # ---------- first tap: unlock + start ----------
        await tap(200, 720); await page.wait_for_timeout(900)
        s = await A()
        check('first tap unlocks audio, starts the run, engine and music', s['unlocked'] and s['ctx'] == 'running' and s['engineOn'] and s['music']
              and await ev('LongDrive.state.current') == 'playing', f"ctx {s['ctx']} engine {s['engineOn']} music {s['music']}")
        check('start sound played once', s['stats']['played'].get('uiStart') == 1)
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')

        # ---------- engine follows speed ----------
        r_low = (await A())['engineRate']
        await ev('LongDrive.game.runTime = 400'); await page.wait_for_timeout(700)
        s = await A(); r_high = s['engineRate']
        check('engine pitch rises with speed', r_high > r_low + 0.4, f'rate {r_low} → {r_high} (speed {await ev("Math.round(LongDrive.game.speed*3.6)")} km/h)')
        check('acceleration opens the engine up (positive load), steady speed settles', s['engineLoad'] > 0.2, f"load {s['engineLoad']}")
        await page.wait_for_timeout(2500)
        check('…and load returns towards 0 at steady speed', abs((await A())['engineLoad']) < 0.1, str((await A())['engineLoad']))
        await ev('LongDrive.game.runTime = 0'); await page.wait_for_timeout(500)
        check('slowing down: negative load (engine note drops and darkens)', (await A())['engineLoad'] < -0.2, str((await A())['engineLoad']))
        await page.wait_for_timeout(2500)

        # ---------- passing traffic: cues, limited ----------
        st0 = (await A())['stats']
        await ev(f"{ADD_CAR}('sedan', 1, 30, 5)")
        await page.wait_for_timeout(1600)
        st1 = (await A())['stats']
        check('a car passing in the next lane makes a pass-by whoosh', st1['played'].get('pass', 0) == st0['played'].get('pass', 0) + 1)
        # a wall of 14 cars passing at once
        await ev(f"(() => {{ for (let i = 0; i < 7; i++) {{ {ADD_CAR}('hatch', 1, 26 + i * 0.6, 5); {ADD_CAR}('hatch', -1, 26 + i * 0.6, 5); }} }})()")
        maxv = 0
        for _ in range(40):
            maxv = max(maxv, await ev("LongDrive.audio.debugState().voiceNames.filter(n => n === 'pass').length")); await page.wait_for_timeout(25)
        st2 = (await A())['stats']
        n_pass = st2['played'].get('pass', 0) - st1['played'].get('pass', 0)
        check('14 cars passing together: at most 2 whooshes at once, the rest suppressed', maxv <= 2 and n_pass <= 7 and st2['suppressed'].get('pass', 0) > 0,
              f'{n_pass} played, max {maxv} at once, suppressed {st2["suppressed"].get("pass", 0)}')

        # ---------- near-miss spam ----------
        before = (await A())['stats']['played'].get('near', 0)
        mx, el = await ev("""(async () => { let m = 0; const t0 = LongDrive.audio.ctx.currentTime; for (let i = 0; i < 20; i++) { LongDrive.audio.nearMiss(i, i % 2 ? 1 : -1);
          m = Math.max(m, LongDrive.audio.debugState().voiceNames.filter(n => n === 'near').length); await new Promise(r => setTimeout(r, 15)); } return [m, LongDrive.audio.ctx.currentTime - t0]; })()""")
        st = (await A())['stats']
        n = st['played'].get('near', 0) - before
        check('20 near-miss triggers in a burst: never more than 2 whooshes at once, at most one per 90 ms', mx <= 2 and n <= el / 0.09 + 1 and n < 20,
              f"{n} played over {el:.2f} s, max {mx} at once")

        # ---------- a real near miss in the game ----------
        await page.wait_for_timeout(400)
        before = (await A())['stats']['played'].get('near', 0)
        cid = await ev(f"{ADD_CAR}('hatch', 0, 42, 10)")
        await ev(f"LongDrive.game.testDodge = {{ id: {cid}, ttc: 0.09 }}")
        for _ in range(80):
            if await ev(f"(()=>{{const c=LongDrive.game.traffic.cars.find(x=>x.id==={cid});return !c||(c.enc&&c.enc.done)}})()"): break
            await page.wait_for_timeout(50)
        await page.wait_for_timeout(300)
        check('a genuine near miss plays the near-miss whoosh', (await A())['stats']['played'].get('near', 0) == before + 1 and await ev('LongDrive.game.scoring.nearMisses') >= 1)

        # ---------- Ghost ----------
        e0 = (await A())['stats']['played']
        await ev("LongDrive.game.ghost.energy = 2")
        await ev("LongDrive.game.hooks.ghost && 0")  # (energy comes from real near misses elsewhere)
        await ev("LongDrive.game.ghost.charges = 1"); await page.keyboard.press('ShiftLeft'); await page.wait_for_timeout(250)
        s = await A()
        check('Ghost activation: activation sound + energy hum running', s['stats']['played'].get('ghostOn', 0) == e0.get('ghostOn', 0) + 1 and s['ghostHum'])
        await page.wait_for_timeout(2600)
        s = await A()
        check('Ghost expiry: expiry sound, hum stopped', s['stats']['played'].get('ghostOff', 0) == e0.get('ghostOff', 0) + 1 and not s['ghostHum'])
        await ev("LongDrive.game.ghost.charges = 0; LongDrive.game.ghost.energy = LongDrive.game.ghost.need - 1")
        cid = await ev(f"{ADD_CAR}('hatch', 0, 42, 10)")
        await ev(f"LongDrive.game.testDodge = {{ id: {cid}, ttc: 0.09 }}")
        for _ in range(80):
            if await ev(f"(()=>{{const c=LongDrive.game.traffic.cars.find(x=>x.id==={cid});return !c||(c.enc&&c.enc.done)}})()"): break
            await page.wait_for_timeout(50)
        await page.wait_for_timeout(300)
        s = await A()
        check('last near miss of a cycle: charge-earned reward sound', s['stats']['played'].get('ghostCharge', 0) >= 1 and await ev('LongDrive.game.ghost.charges') == 1)
        check('Ghost economy untouched by sound (1 charge stored, energy reset)', await ev('[LongDrive.game.ghost.charges, LongDrive.game.ghost.energy]') == [1, 0])

        # ---------- pause / resume ----------
        await ev("LongDrive.audio.play('ghostOn')")  # a one-shot in flight
        await page.keyboard.press('Escape'); await page.wait_for_timeout(400)
        s = await A()
        check('pause: game sound fades to silence, one-shots stopped, music steps back (still playing)', s['pauseGain'] < 0.01 and
              not [n for n in s['voiceNames'] if not n.startswith('ui')] and s['musicMood'] < 0.75 and s['music'], f"pauseGain {s['pauseGain']} voices {s['voiceNames']} mood {s['musicMood']}")
        await page.keyboard.press('Escape'); await page.wait_for_timeout(500)
        s = await A()
        check('resume: game sound fades back, engine still running', s['pauseGain'] > 0.95 and s['engineOn'] and s['musicMood'] > 0.7)

        # ---------- restart from pause ----------
        await page.keyboard.press('Escape'); await page.wait_for_timeout(300)
        await page.click('#btn-restart-pause'); await page.wait_for_timeout(600)
        s = await A()
        check('restart: run restarts with a fresh engine, nothing left over', await ev('LongDrive.state.current') == 'playing' and s['engineOn'] and s['pauseGain'] > 0.95 and not s['ghostHum'])

        # ---------- crash + game over ----------
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')
        p0 = (await A())['stats']['played']
        await ev(f"{ADD_CAR}('sedan', 0, 12, 1)")
        await page.wait_for_timeout(500)
        s = await A()
        check('collision: layered impact (body + metal + plate + glass), music dips but keeps playing', all(s['stats']['played'].get(k, 0) == p0.get(k, 0) + 1 for k in ('crashBody', 'crashMetal', 'crashPlate', 'crashGlass'))
              and s['musicDuck'] < 0.8 and s['music'], f"duck {s['musicDuck']}")
        await page.wait_for_timeout(1500)
        s = await A()
        check('game over: game-over sound, engine stopped', await ev('LongDrive.state.current') == 'gameOver' and s['stats']['played'].get('gameOver', 0) == p0.get('gameOver', 0) + 1 and not s['engineOn'])

        # ---------- output level (simulated speaker: analyser on the final mix) ----------
        await page.keyboard.press('Space'); await page.wait_for_timeout(300)
        await ev('LongDrive.game.trafficEnabled = true; LongDrive.game.runTime = 200; window.__m = LongDrive.audio.meter()')
        await page.wait_for_timeout(3500)
        await ev("LongDrive.game.ghost.charges = 1"); await page.keyboard.press('ShiftLeft')
        for i in range(6): await ev(f"{ADD_CAR}('hatch', {1 if i % 2 else -1}, 22 + {i} * 3, 8)")
        await page.wait_for_timeout(3000)
        m = await ev('window.__m.stop()')
        rms = [r for r in m['rms'] if r > 0]
        check('mixed output: audible, never clips (limiter), steady level', m['peak'] < 1.0 and rms and max(rms) > 0.02 and sum(rms) / len(rms) > 0.01,
              f"peak {m['peak']:.2f}, RMS avg {sum(rms) / max(1, len(rms)):.3f}, max {max(rms) if rms else 0:.3f}")

        # ---------- settings: sliders, mute, saved separately ----------
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0; LongDrive.game.ghost.active = false')
        for _ in range(40):  # a crash may be in progress: wait for it, then start a clean run
            st_, md_ = await ev('[LongDrive.state.current, LongDrive.game.mode]')
            if st_ == 'playing' and md_ == 'run': break
            if st_ == 'gameOver':
                await page.keyboard.press('Space'); await page.wait_for_timeout(200)
                await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')
            await page.wait_for_timeout(100)
        await page.keyboard.press('Escape'); await page.wait_for_timeout(300)
        await page.click('#btn-sound-pause'); await page.wait_for_timeout(300)
        check('sound panel opens from pause', await ev("document.getElementById('scr-sound').classList.contains('on')"))
        save_before = await ev("localStorage.getItem('longdrive.save')")
        await page.fill('#snd-fx', '40'); await page.dispatch_event('#snd-fx', 'input')
        await page.fill('#snd-music', '0'); await page.dispatch_event('#snd-music', 'input')
        await page.wait_for_timeout(400)
        s = await A()
        check('effects slider sets the effects channel only', abs(s['settings']['fx'] - 0.4) < 1e-6 and abs(s['busTarget']['fx'] - 0.16 * 1.4) < 0.02 and s['busTarget']['engine'] > 0.5, f"bus {s['busTarget']}")
        check('music slider at 0 silences the music channel', s['settings']['music'] == 0 and s['musicBus'] < 0.01)
        await page.click('#np-onoff'); await page.wait_for_timeout(700)
        check('Music off: the song pauses (button says Music off)', not (await A())['music'] and await ev("document.getElementById('np-onoff').textContent") == 'Music off')
        await page.click('#snd-mute'); await page.wait_for_timeout(250)
        s = await A()
        check('mute: everything silent, button says Unmute', s['settings']['muted'] and s['master'] < 0.02 and await ev("document.getElementById('snd-mute').textContent") == 'Unmute')
        saved = json.loads(await ev("localStorage.getItem('longdrive.audio')"))
        check('settings saved in their own key; game save untouched', saved == {'v': 2, 'music': 0, 'engine': 0.75, 'road': 0.55, 'fx': 0.4, 'ui': 0.5, 'musicOn': False, 'sfxOn': True, 'muted': True} and await ev("localStorage.getItem('longdrive.save')") == save_before, str(saved))
        await page.click('#snd-done'); await page.wait_for_timeout(300)
        check('panel closes back to the pause screen', await ev("!document.getElementById('scr-sound').classList.contains('on') && LongDrive.state.current === 'paused'"))

        # ---------- reload: settings restored; panel from the start screen ----------
        await page.reload(); await page.wait_for_timeout(2200)
        s = await A()
        check('after reopening: volumes, music off and mute restored', {k: s['settings'][k] for k in ('fx', 'music', 'musicOn', 'muted')} == {'fx': 0.4, 'music': 0, 'musicOn': False, 'muted': True} and s['master'] < 0.02)
        await page.click('#menu-settings'); await page.wait_for_timeout(300)
        await tap(12, 430); await page.keyboard.press('Space'); await page.wait_for_timeout(300)
        check('start screen: Settings opens the panel; taps/keys on it never start a run',
              await ev("document.getElementById('scr-sound').classList.contains('on')") and await ev('LongDrive.state.current') == 'ready')
        await page.click('#snd-mute'); await page.click('#np-onoff')
        await page.fill('#snd-music', '30'); await page.dispatch_event('#snd-music', 'input'); await page.click('#snd-done'); await page.wait_for_timeout(300)
        await page.screenshot(path=os.path.join(OUT, 'sound-start.png'))
        await page.click('#menu-settings'); await page.wait_for_timeout(300)
        await page.screenshot(path=os.path.join(OUT, 'sound-panel.png'))
        await page.click('#snd-done')
        check('unmuted again', not (await A())['settings']['muted'])

        # ---------- leaving the app ----------
        await tap(200, 720); await page.wait_for_timeout(600)
        await ev("""Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                   document.dispatchEvent(new Event('visibilitychange'));""")
        await page.wait_for_timeout(300)
        s = await A()
        check('app hidden: audio suspended and the game paused', s['ctx'] == 'suspended' and await ev('LongDrive.state.current') == 'paused')
        q = await ev("(() => { const n0 = LongDrive.audio.debugState().stats.played.near || 0; LongDrive.audio.nearMiss(1, 1); LongDrive.audio.pass(1, 20); return LongDrive.audio.debugState().voiceNames.filter(n => n === 'near' || n === 'pass').length; })()")
        check('…and nothing queues up while hidden', q == 0)
        await ev("""Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
                   document.dispatchEvent(new Event('visibilitychange'));""")
        await page.wait_for_timeout(400)
        check('app visible again: audio resumes (still paused until the player resumes)', (await A())['ctx'] == 'running' and await ev('LongDrive.state.current') == 'paused')
        check('no page errors', not errs, '; '.join(errs))

        # ---------- Stage 2.3: sound check panel (fresh launch, first gesture = a test button) ----------
        ctx2 = await b.new_context(viewport={'width': 393, 'height': 852}, device_scale_factor=2, is_mobile=True, has_touch=True); await ctx2.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        # Pretend to be Safari 17+: an audio-session object the game must set to "playback" (never "ambient").
        await ctx2.add_init_script("Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' }, configurable: true });")
        pg = await ctx2.new_page(); ev2 = pg.evaluate; errs2 = []; pg.on('pageerror', lambda e: errs2.append(str(e)))
        await pg.add_init_script(NO_SPLASH)
        await pg.goto(BASE + '?debug=1'); await pg.wait_for_timeout(2500)
        D = lambda: ev2('LongDrive.audio.diagnostics()')
        d = await D()
        check('audio session declared as "playback" (not "ambient", which the silent switch mutes)', await ev2('navigator.audioSession.type') == 'playback' and d['session'] == 'playback', str(d['session']))
        check('before any tap: diagnostics report files loaded, not unlocked', d['files'] == N_SOUNDS and d['filesTotal'] == N_SOUNDS and not d['unlocked'] and d['errors'] == [], str(d))
        await pg.click('#menu-settings'); await pg.wait_for_timeout(400)
        txt = await ev2("document.getElementById('snd-diag').textContent")
        check('sound panel shows the diagnostics (files, context, unlock, session, output, playing, errors)',
              all(k in txt for k in ('FILES', f'{N_SOUNDS}/{N_SOUNDS}', 'SONG', 'CONTEXT', 'SESSION', 'playback', 'OUTPUT', 'PLAYING', 'ERRORS')), txt.replace('\n', ' | '))
        await pg.click('[data-test=tone]'); await pg.wait_for_timeout(250)
        d = await D()
        check('"Test tone" unlocks audio (a tap on the panel is a real gesture) and plays an oscillator tone', d['unlocked'] and d['context'] == 'running' and d['lastTest'].startswith('tone') and 'running' in d['lastTest'], d['lastTest'])
        m = await ev2('window.__m = LongDrive.audio.meter(); 0')
        await pg.click('[data-test=tone]'); await pg.wait_for_timeout(500)
        r = await ev2('window.__m.stop()')
        check('…and the tone really reaches the output (analyser on the final mix)', r['peak'] > 0.05, f"peak {r['peak']:.3f}")
        await pg.click('[data-test=engine]'); await pg.wait_for_timeout(500)
        d = await D()
        check('"Engine" test plays the engine loop (revs up and back)', 'test engine' in d['playing'], str(d['playing']))
        await pg.wait_for_timeout(3200)
        check('…and stops by itself after ~3 s', 'test engine' not in (await D())['playing'])
        n0 = (await ev2('LongDrive.audio.debugState()'))['stats']['played'].get('near', 0)
        await pg.click('[data-test=near]'); await pg.wait_for_timeout(150)
        s1 = await ev2('LongDrive.audio.debugState()')
        check('"Near miss" test plays the near-miss whoosh', s1['stats']['played'].get('near', 0) == n0 + 1 or 'near' in (await D())['playing'])
        g0 = s1['stats']['played'].get('ghostOn', 0)
        await pg.click('[data-test=ghost]'); await pg.wait_for_timeout(300)
        d = await D()
        check('"Ghost" test plays activation + hum', (await ev2('LongDrive.audio.debugState()'))['stats']['played'].get('ghostOn', 0) == g0 + 1 and 'test engine' in d['playing'], str(d['playing']))
        check('sound check never starts a run', await ev2('LongDrive.state.current') == 'ready')
        await pg.click('#snd-mute'); await pg.wait_for_timeout(600)
        txt = await ev2("document.getElementById('snd-diag').textContent")
        check('diagnostics show MUTED when muted', 'MUTED' in txt)
        await pg.click('#snd-mute')
        await pg.fill('#snd-fx', '0'); await pg.dispatch_event('#snd-fx', 'input'); await pg.wait_for_timeout(700)
        check('effects volume 0 is reported (explains silence)', 'fx 0%' in await ev2("document.getElementById('snd-diag').textContent"))
        await pg.fill('#snd-fx', '75'); await pg.dispatch_event('#snd-fx', 'input')
        await pg.screenshot(path=os.path.join(OUT, 'sound-check.png'))
        check('no errors in the sound check', not errs2 and (await D())['errors'] == [], '; '.join(errs2) + str((await D())['errors']))
        await ctx2.close()
        await b.close()

    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed  (Chrome Web Audio; not a physical iPhone speaker)')
    sys.exit(1 if bad else 0)

asyncio.run(main())
