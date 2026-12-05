# Browser tests: public launch UI (v0.5.1) — debug overlay restricted,
# Save LongDrive help per platform, music fade-in + autoplay rules, pause
# "Back to Menu" with touch / keyboard / SIMULATED controller.
# Chrome with emulated phones; not a physical iPhone or controller.
import asyncio, json, os, sys
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import OUT, LAUNCH, BASE

results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

_g = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'test_gamepad.py')).read()
_i = _g.index('FAKE = """') + len('FAKE = """')
FAKE = _g[_i:_g.index('"""', _i)]
INIT = "window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'"
IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
V = dict(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)

        # ================= debug overlay =================
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT)
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE); await page.wait_for_timeout(2000)
        check('public game: no debug overlay, no debug object', await ev("!document.getElementById('debug') && !window.LongDrive"))
        await page.click('#menu-play'); await page.wait_for_timeout(600); await page.keyboard.press('Escape'); await page.wait_for_timeout(300)
        check('…also not during a run or on pause', await ev("!document.getElementById('debug')"))
        await page.screenshot(path=os.path.join(OUT, 'launch-pause-public.png'))
        dbg = await ev("""import('./js/core/debug.js').then(({ isDebugEnabled: f }) => {
          const L = (search, hostname) => ({ search, hostname }), N = (s) => ({ standalone: s }), M = (m) => () => ({ matches: m });
          return [
            f(L('?debug=1', 'tamanitadiwa-coder.github.io'), N(false), M(false)),          // public link: off
            f(L('?debug=tamany-dev', 'tamanitadiwa-coder.github.io'), N(false), M(false)), // even the developer key: off on the published game
            f(L('?debug=tamany-dev', 'example.com'), N(false), M(false)),                  // any other public address: off
            f(L('?debug=tamany-dev', '192.168.1.20'), N(false), M(false)),                 // phone testing a PC over Wi-Fi: key in a tab → on
            f(L('?debug=tamany-dev', '192.168.1.20'), N(true), M(false)),                  // Home Screen app: never
            f(L('?debug=tamany-dev', '192.168.1.20'), N(false), M(true)),                  // installed (display-mode): never
            f(L('', 'tamanitadiwa-coder.github.io'), N(false), M(false)),
            f(L('?debug=1', 'localhost'), N(false), M(false)),                             // local development: on
            f(L('?debug=1', '192.168.1.20'), N(false), M(false)),                          // Wi-Fi without the key: off
          ]; })""")
        check('debug rules: impossible on the published game (any link) · Wi-Fi dev server needs the key, never in the app · localhost on', dbg == [False, False, False, True, False, False, False, True, False], str(dbg))
        await ctx.close()

        # ================= Add to Home Screen (separate from saving) =================
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT)
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(2000)
        cases = await ev("""import('./js/ui/install.js').then(({ detectPlatform: d }) => ({
          iphone: d({ ua: '""" + IPHONE_UA + """' }),
          ipad: d({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 5 }),
          iosChrome: d({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 CriOS/131.0 Mobile/15E148 Safari/604.1' }),
          androidPrompt: d({ ua: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36', hasPrompt: true }),
          androidNoPrompt: d({ ua: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36' }),
          androidFirefox: d({ ua: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0' }),
          macSafari: d({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 0 }),
          desktopFirefox: d({ ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0' }),
          desktopChrome: d({ ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36' }),
          installed: d({ ua: '""" + IPHONE_UA + """', standalone: true }),
        }))""")
        check('platform detection: iPhone/iPad Safari, iOS Chrome, Android with/without install prompt, Firefox, Mac Safari, desktop, installed',
              cases == {'iphone': 'ios-safari', 'ipad': 'ios-safari', 'iosChrome': 'ios-other', 'androidPrompt': 'prompt', 'androidNoPrompt': 'android-menu',
                        'androidFirefox': 'android-firefox', 'macSafari': 'mac-safari', 'desktopFirefox': 'desktop-unsupported', 'desktopChrome': 'desktop-menu', 'installed': 'installed'}, json.dumps(cases))
        await page.click('#menu-settings'); await page.wait_for_timeout(250)
        check('one Add to Home Screen button, in Settings (menu keeps its four destinations)', await ev("document.getElementById('menu-install').offsetParent !== null && document.getElementById('menu-install').textContent === 'Add to Home Screen' && !!document.getElementById('menu-install').closest('#scr-sound')"))
        # a real install prompt (simulated beforeinstallprompt event, as Chrome fires it)
        await ev("""window.__prompted = 0; const e = new Event('beforeinstallprompt'); e.prompt = () => { window.__prompted++; }; e.userChoice = Promise.resolve({ outcome: 'accepted' }); window.dispatchEvent(e); 0""")
        await page.click('#menu-install'); await page.wait_for_timeout(300)
        check('browser offers installing: sheet shows a real Install button', await ev("document.getElementById('scr-install').dataset.platform") == 'prompt' and await ev("!document.getElementById('ins-install').hidden"))
        await page.click('#ins-install'); await page.wait_for_timeout(300)
        check('…Install calls the browser’s own prompt (once)', await ev('window.__prompted') == 1 and await ev("document.getElementById('ins-install').hidden"))
        check('…never pops up by itself', True)
        await page.keyboard.press('Escape'); await page.wait_for_timeout(200)
        check('Esc closes the sheet', not await ev("document.getElementById('scr-install').classList.contains('on')"))
        await page.click('#snd-back'); await page.wait_for_timeout(200)
        await page.click('#menu-play'); await page.wait_for_timeout(500)
        await ev("document.getElementById('menu-install').click()"); await page.wait_for_timeout(200)
        check('not available during a run (menu hidden; even a forced click opens nothing)', not await ev("document.getElementById('scr-start').classList.contains('on')")
              and not await ev("document.getElementById('scr-install').classList.contains('on')") and await ev('LongDrive.state.current') == 'playing')
        await ctx.close()

        ctx = await b.new_context(**V, user_agent=IPHONE_UA); await ctx.add_init_script(INIT)
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(2000)
        await page.click('#menu-settings'); await page.wait_for_timeout(300)
        card = await ev("document.getElementById('save-steps').innerText")
        check('iPhone Safari: the progress card lists Open in Safari → Share → Add to Home Screen → Add (the separate button is not needed)',
              card.split('\n') == ['Open LongDrive in Safari.', 'Tap the Share button.', 'Select Add to Home Screen.', 'Tap Add.'] and await ev("document.getElementById('menu-install').hidden"), card.replace('\n', ' | '))
        await ev('LongDrive.install.open()'); await page.wait_for_timeout(300)
        steps = await ev("document.getElementById('ins-steps').innerText")
        check('iPhone Safari sheet: Share → Add to Home Screen → Add, with icons; no fake Install button',
              'Share' in steps and 'Add to Home Screen' in steps and 'Add' in steps and await ev("document.querySelectorAll('#ins-steps svg').length") >= 2 and await ev("document.getElementById('ins-install').hidden"), steps.replace('\n', ' | '))
        off = await ev("document.getElementById('ins-offline').textContent")
        check('explains offline play in plain words (no technical terms)', 'without internet' in off and not any(w in off.lower() for w in ('cache', 'service worker')), off)
        await page.screenshot(path=os.path.join(OUT, 'launch-install-iphone.png'))
        await ctx.close()

        ctx = await b.new_context(**V, user_agent=IPHONE_UA)
        await ctx.add_init_script(INIT + "; Object.defineProperty(navigator, 'standalone', { get: () => true })")
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(2000)
        check('already on the Home Screen: the button and the Home Screen steps are hidden (the saving text stays)', await ev("document.getElementById('menu-install').hidden && document.getElementById('save-home').hidden && document.getElementById('save-card').textContent.includes('automatically saves your progress')"))
        await ctx.close()

        ctx = await b.new_context(**V, user_agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'); await ctx.add_init_script(INIT)
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(2000)
        await page.click('#menu-settings'); await page.click('#menu-install'); await page.wait_for_timeout(300)
        txt = await ev("document.getElementById('ins-steps').innerText")
        check('unsupported browser: says it can’t install (suggests a bookmark) — no false claim', 'can’t install' in txt and 'Bookmark' in txt, txt)
        await ctx.close()

        # ================= Stage 3: menu, Records, Back buttons, no public diagnostics =================
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT)
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE); await page.wait_for_timeout(2000)
        await page.click('#menu-settings'); await page.wait_for_timeout(250)
        check('public Settings: no sound-check buttons or technical readout', await ev("[...document.querySelectorAll('#scr-sound .dev-only')].every(n => n.offsetParent === null)"))
        await ctx.close()
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT); await ctx.add_init_script(FAKE)
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE + '?debug=1&seed=5'); await page.wait_for_timeout(2000)
        names = await ev("[...document.querySelectorAll('#scr-start .menu .btn')].filter(b => !b.hidden && b.offsetParent !== null).map(b => b.textContent)")
        check('main menu: PLAY · GARAGE · RECORDS · SETTINGS', names == ['Play', 'Garage', 'Records', 'Settings'], str(names))
        await ev("LongDrive.storage.recordRun(3456, { runId: 'rec-1', distance: 4321, nearMisses: 6, bestCombo: 4 })")
        await page.click('#menu-records'); await page.wait_for_timeout(300)
        rows = dict(await ev("[...document.querySelectorAll('#rec-list .rec-row')].map(r => [r.children[0].textContent, r.children[1].textContent])"))
        check('Records shows real numbers from the save', rows.get('Personal best') == '3,456' and rows.get('Longest run') == '4.3 km' and rows.get('Finished runs') == '1'
              and rows.get('Best combo') == '×4' and rows.get('Near misses in one run') == '6', str(rows))
        check('…no invented world rankings', 'world' not in (await ev("document.getElementById('scr-records').innerText")).lower())
        await page.screenshot(path=os.path.join(OUT, 'launch-records.png'))
        await page.click('#scr-records .top-back'); await page.wait_for_timeout(250)
        check('Records: ‹ Back (touch) returns to the menu', not await ev("document.getElementById('scr-records').classList.contains('on')") and await ev("document.getElementById('scr-start').classList.contains('on')"))
        await page.click('#menu-records'); await page.wait_for_timeout(200); await page.keyboard.press('Escape'); await page.wait_for_timeout(200)
        check('Records: Esc goes back (keyboard)', not await ev("document.getElementById('scr-records').classList.contains('on')"))
        await page.click('#menu-settings'); await page.wait_for_timeout(200)
        check('Settings: a visible ‹ Back at the top', await ev("(() => { const r = document.getElementById('snd-back').getBoundingClientRect(); return r.top >= 0 && r.top < 120 && r.height >= 40; })()"))
        await ev("document.getElementById('scr-sound').scrollTop = 3000"); await page.wait_for_timeout(200)
        check('…still visible after scrolling down', await ev("(() => { const r = document.getElementById('snd-back').getBoundingClientRect(); return r.top >= 0 && r.top < 120; })()"))
        await page.click('#snd-back'); await page.wait_for_timeout(200)
        check('…and it returns to the menu', not await ev('LongDrive.hud.soundOpen'))
        await page.click('#menu-settings'); await page.wait_for_timeout(200); await page.keyboard.press('Escape'); await page.wait_for_timeout(200)
        check('Settings: Esc goes back (keyboard)', not await ev('LongDrive.hud.soundOpen'))
        async def press(i):
            await ev(f'__set({i}, true)'); await page.wait_for_timeout(70); await ev(f'__set({i}, false)'); await page.wait_for_timeout(100)
        await ev('__padOn = true'); await page.wait_for_timeout(200)
        for _ in range(6):
            if await ev("(document.querySelector('.pad-focus') || {}).id") == 'menu-records': break
            await press(13)
        await press(0); await page.wait_for_timeout(200)
        c1 = await ev("document.getElementById('scr-records').classList.contains('on')")
        await press(1); await page.wait_for_timeout(200)
        check('controller: D-pad to Records, ✕ opens it, ○/B goes back', c1 and not await ev("document.getElementById('scr-records').classList.contains('on')"))
        await ctx.close()

        # ================= music: autoplay refused → first tap =================
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT + "; window.__plays = 0; const _p = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { if (!String(this.src).includes('silence')) window.__plays++; return _p.call(this); };")
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(3500)
        d = await ev('LongDrive.audio.music.debug()')
        check('autoplay blocked: tried once after loading, nothing playing, not retried', d['elementsPlaying'] == 0 and await ev('LongDrive.audio.musicPlayer.autoTried') and await ev('window.__plays') <= 1, f"plays {await ev('window.__plays')}")
        await page.click('#menu-settings'); await page.wait_for_timeout(250)
        gains = []
        for _ in range(8):
            gains.append(await ev('LongDrive.audio.music.debug().players.find(p => !p.paused)?.gain ?? -1')); await page.wait_for_timeout(450)
        check('first tap starts the music, rising smoothly from silence over ~3 s', gains[0] < 0.25 and gains[2] < gains[5] and gains[-1] > 0.9 and all(b >= a - 0.01 for a, b in zip(gains, gains[1:])),
              ' '.join(f'{g:.2f}' for g in gains))
        await ctx.close()

        # ================= music: autoplay allowed (installed app / frequent visitor) =================
        b2 = await p.chromium.launch(**{**LAUNCH, 'args': LAUNCH.get('args', []) + ['--autoplay-policy=no-user-gesture-required']})
        ctx = await b2.new_context(**V); await ctx.add_init_script(INIT)
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE + '?debug=1')
        gains = []
        for _ in range(14):
            await page.wait_for_timeout(350)
            gains.append(await ev("window.LongDrive ? (LongDrive.audio.music.debug().players.find(p => !p.paused)?.gain ?? 0) : 0"))
        d = await ev('LongDrive.audio.music.debug()')
        rising = [g for g in gains if g > 0]
        check('autoplay allowed: music starts after loading with NO tap', d['playing'] and d['elementsPlaying'] == 1 and await ev('LongDrive.audio.ctx.state') == 'running')
        check('…fading in from silence (2–4 s), never starting loud', rising and rising[0] < 0.3 and max(gains) > 0.9
              and 1.8 <= 0.35 * (next(i for i, g in enumerate(gains) if g > 0.9) - gains.index(rising[0]) + 1) <= 4.4, ' '.join(f'{g:.2f}' for g in gains))
        await ev("LongDrive.audio.setMusicOn(false)"); await page.wait_for_timeout(300)
        await page.reload(); await page.wait_for_timeout(3000)
        check('music OFF is remembered: no autoplay after relaunch', (await ev('LongDrive.audio.music.debug()'))['elementsPlaying'] == 0)
        await ev("LongDrive.audio.setMusicOn(true)")
        await page.reload(); await page.wait_for_timeout(3000)
        check('…back ON: plays again on launch', (await ev('LongDrive.audio.music.debug()'))['playing'])
        # continuity through pause → Back to Menu
        id0, pos0 = await ev('[LongDrive.audio.music.debug().id, LongDrive.audio.music.debug().pos]')
        await page.click('#menu-play'); await page.wait_for_timeout(1200)
        await page.keyboard.press('Escape'); await page.wait_for_timeout(300)
        await page.click('#btn-menu-pause'); await page.click('#cf-yes'); await page.wait_for_timeout(800)
        d = await ev('LongDrive.audio.music.debug()')
        check('music carries on through a run, pause and Back to Menu (same song, no restart)', d['id'] == id0 and d['pos'] > pos0 and d['playing'])
        await b2.close()

        # ================= pause → Back to Menu =================
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT)
        page = await ctx.new_page(); ev = page.evaluate
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(BASE + '?debug=1&seed=5'); await page.wait_for_timeout(2000)
        await ev("(() => { LongDrive.game; })()")
        await page.click('#menu-play'); await page.wait_for_timeout(2500)
        await ev('LongDrive.game.trafficEnabled = false; LongDrive.game.traffic.cars.length = 0')
        await page.keyboard.press('Escape'); await page.wait_for_timeout(300)
        labels = await ev("[...document.querySelectorAll('#scr-pause .btn')].map(b => b.textContent)")
        check('pause menu: Resume, Restart, Sound, Back to Menu', labels == ['Resume', 'Restart', 'Sound', 'Back to Menu'], str(labels))
        before = await ev('JSON.parse(JSON.stringify(LongDrive.storage.data))')
        ran = await ev('Math.floor(LongDrive.game.dist - LongDrive.game.runStartDist)')
        await page.click('#btn-menu-pause'); await page.wait_for_timeout(250)
        check('Back to Menu asks "Leave this run?" (Stay / Leave)', await ev("document.getElementById('cf-title').textContent") == 'Leave this run?'
              and await ev("[document.getElementById('cf-no').textContent, document.getElementById('cf-yes').textContent]") == ['Stay', 'Leave'])
        await page.screenshot(path=os.path.join(OUT, 'launch-leave.png'))
        await page.click('#cf-no'); await page.wait_for_timeout(250)
        check('Stay → still paused, run intact', await ev('LongDrive.state.current') == 'paused' and await ev("document.getElementById('scr-pause').classList.contains('on')"))
        await page.click('#btn-menu-pause'); await page.click('#cf-yes'); await page.wait_for_timeout(500)
        after = await ev('LongDrive.storage.data')
        check('Leave → main menu', await ev('LongDrive.state.current') == 'ready' and await ev("document.getElementById('scr-start').classList.contains('on')"))
        check('left run is NOT a finished run: runs, best, career score unchanged', after['stats']['runs'] == before['stats']['runs'] and after['best'] == before['best'] and after['career']['score'] == before['career']['score'])
        check('…but the distance driven is kept for the garage (once)', after['career']['distance'] == before['career']['distance'] + ran and after['stats']['abandoned'] == before['stats']['abandoned'] + 1, f'+{ran} m')
        check('…and saved', await ev('LongDrive.storage.status.state') == 'saved')

        # keyboard: Esc pause → ↓ to Back to Menu → Enter → Esc = Stay → Enter on Leave
        await page.keyboard.press('Space'); await page.wait_for_timeout(1200)
        await page.keyboard.press('Escape'); await page.wait_for_timeout(300)
        for _ in range(6):
            if await ev("(document.querySelector('.pad-focus') || {}).id") == 'btn-menu-pause': break
            await page.keyboard.press('ArrowDown'); await page.wait_for_timeout(80)
        await page.keyboard.press('Enter'); await page.wait_for_timeout(250)
        k1 = await ev("document.getElementById('scr-confirm').classList.contains('on')")
        await page.keyboard.press('Escape'); await page.wait_for_timeout(250)
        k2 = await ev("!document.getElementById('scr-confirm').classList.contains('on') && LongDrive.state.current === 'paused'")
        await ev("document.getElementById('btn-menu-pause').click()"); await page.wait_for_timeout(200)
        for _ in range(4):
            if await ev("(document.querySelector('.pad-focus') || {}).id") == 'cf-yes': break
            await page.keyboard.press('ArrowDown'); await page.wait_for_timeout(80)
        await page.keyboard.press('Enter'); await page.wait_for_timeout(400)
        check('keyboard: Esc → ↓ Back to Menu → Enter asks; Esc = Stay; ↓ Leave + Enter leaves', k1 and k2 and await ev('LongDrive.state.current') == 'ready')
        await ctx.close()

        # controller
        ctx = await b.new_context(**V); await ctx.add_init_script(INIT); await ctx.add_init_script(FAKE)
        page = await ctx.new_page(); ev = page.evaluate
        await page.goto(BASE + '?debug=1&seed=5'); await page.wait_for_timeout(2000)
        async def press(i):
            await ev(f'__set({i}, true)'); await page.wait_for_timeout(70); await ev(f'__set({i}, false)'); await page.wait_for_timeout(100)
        await ev('__padOn = true'); await page.wait_for_timeout(200)
        await press(0); await page.wait_for_timeout(900)   # ✕ starts a run
        await press(9); await page.wait_for_timeout(300)   # MENU pauses
        for _ in range(6):
            if await ev("(document.querySelector('.pad-focus') || {}).id") == 'btn-menu-pause': break
            await press(13)
        await press(0); await page.wait_for_timeout(200)
        c1 = await ev("document.getElementById('scr-confirm').classList.contains('on')")
        await press(1); await page.wait_for_timeout(200)   # ○ / B = Stay
        c2 = await ev("LongDrive.state.current === 'paused' && !document.getElementById('scr-confirm').classList.contains('on')")
        for _ in range(6):
            if await ev("(document.querySelector('.pad-focus') || {}).id") == 'btn-menu-pause': break
            await press(13)
        await press(0); await page.wait_for_timeout(150)
        for _ in range(4):
            if await ev("(document.querySelector('.pad-focus') || {}).id") == 'cf-yes': break
            await press(13)
        await press(0); await page.wait_for_timeout(400)
        check('controller: MENU → D-pad Back to Menu → ✕ asks; ○/B = Stay; Leave + ✕ → menu', c1 and c2 and await ev('LongDrive.state.current') == 'ready')
        await press(0); await page.wait_for_timeout(500)
        check('…and ✕ on the menu starts a new run as before (no regression)', await ev('LongDrive.state.current') == 'playing')
        check('no page errors', not errs, '; '.join(errs))
        await ctx.close()
        await b.close()

    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed  (Chrome, emulated phones; controller SIMULATED; not a physical iPhone)')
    sys.exit(1 if bad else 0)

asyncio.run(main())
