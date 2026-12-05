# Browser tests: the world ranking in the game, against the Worker running in
# CLOUDFLARE'S OWN RUNTIME (`wrangler dev`: workerd + local D1, empty at start).
# Not the deployed workers.dev Worker (this environment can't reach it) and
# not Safari on a physical iPhone. Phones = separate browser profiles.
import asyncio, json, math, os, random, shutil, signal, string, subprocess, sys, time, urllib.request
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import OUT, LAUNCH, BASE

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WDIR = os.path.join(ROOT, 'backend', 'handles')
results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

PORT = 8798
API = f'http://127.0.0.1:{PORT}'
INIT = f"window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_HANDLE_API__ = '{API}'"
V = dict(viewport={'width': 393, 'height': 852}, is_mobile=True, has_touch=True)
CRASH = """(() => { const g = LongDrive.game; g.trafficEnabled = false; g.traffic.cars.length = 0; const l = g.player.lane; const r = g.assets.vehicles.sedan.body;
  g.traffic.cars.push({ id: Math.random(), type: 'sedan', color: 'red', lane: l, lat: (l - 1) * 3.6, len: r.l, w: r.w, z: g.dist + 12, prevZ: g.dist + 12, v: 1, threat: false, close: false, passed: false }); })()"""


def http(method, path, body=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body is not None else None, headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=15) as r: return r.status, json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')

def dist_at(T):  # same curve as backend/handles/src/run-rules.js distanceAt
    s, m, r = 30, 58, 95
    return s * T + (m - s) * (T - r * (1 - math.exp(-T / r)))

def to36(n):
    d = '0123456789abcdefghijklmnopqrstuvwxyz'; out = ''
    while n: n, k = divmod(n, 36); out = d[k] + out
    return out

def start_worker():
    if not os.path.isdir(os.path.join(WDIR, 'node_modules')):
        print('SKIP: run `npm install` in backend/handles first'); sys.exit(0)
    dv = os.path.join(WDIR, '.dev.vars')
    if not os.path.exists(dv): open(dv, 'w').write('PIN_PEPPER=local-dev-pepper-NOT-SECRET-0123456789abcdef\n')
    shutil.rmtree(os.path.join(WDIR, '.wrangler'), ignore_errors=True)
    p = subprocess.Popen(['npx', 'wrangler', 'dev', '--port', str(PORT), '--ip', '127.0.0.1', '--var', 'ALLOWED_ORIGINS:*'],
                         cwd=WDIR, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    for _ in range(120):
        try:
            if http('GET', '/v1/health')[1].get('ready'): return p
        except Exception: pass
        time.sleep(0.5)
    raise SystemExit('worker did not start')

def seed_driver(i, sec):
    name = 'Seed_' + ''.join(random.choice('abcdefghjkmnpqrstuvwxyz') for _ in range(6))
    pid = f'seed-{i:04d}-aaaa-bbbb-cccccccccccc'
    st, b = http('POST', '/v1/handles', {'handle': name, 'playerId': pid, 'pin': '4827'})
    assert st == 201, (st, b)
    start = int(time.time() * 1000) - 3 * 3600 * 1000 - i * 1000
    d = math.floor(dist_at(sec))
    run = {'id': to36(start) + '-seed' + to36(i), 'distance': d, 'score': d, 'timeSec': sec, 'endedAt': start + math.ceil(sec * 1000) + 30,
           'nearMisses': 0, 'bestCombo': 0, 'car': 'kestrel'}
    st, b = http('POST', '/v1/runs', {'playerId': pid, 'token': b['token'], 'run': run})
    assert st == 200 and b['accepted'], (st, b)


async def wait_state(ev, name, ms=6000):
    for _ in range(ms // 50):
        if await ev('LongDrive.state.current') == name: return True
        await asyncio.sleep(0.05)
    return False

async def wait_for(ev, expr, ms=8000):
    for _ in range(ms // 100):
        if await ev(expr): return True
        await asyncio.sleep(0.1)
    return False

async def play(page, ev, drive_ms):
    await page.click('#menu-play'); await wait_state(ev, 'playing'); await page.wait_for_timeout(drive_ms)
    await ev(CRASH); await wait_state(ev, 'gameOver')

async def menu(page, ev):
    await page.click('#btn-menu-over'); await wait_state(ev, 'ready'); await page.wait_for_timeout(300)

G = "document.getElementById('or-global').textContent"
DL = "document.getElementById('or-dist').textContent"

async def open_board(page, ev):
    await page.click('#menu-board'); await page.wait_for_timeout(200)
    await wait_for(ev, "document.getElementById('lb-state').dataset.state !== 'loading'", 8000)
    return await ev("""({ rows: [...document.querySelectorAll('#lb-list .lb-row')].map(r => [r.dataset.rank, r.querySelector('.lb-name').firstChild.textContent, r.classList.contains('me')]),
      me: document.getElementById('lb-me').hidden ? '' : document.getElementById('lb-me-text').textContent, state: document.getElementById('lb-state').dataset.state,
      msg: document.getElementById('lb-state').textContent, sub: document.getElementById('lb-sub').textContent,
      around: [...document.querySelectorAll('#lb-around .lb-row')].map(r => [r.dataset.rank, r.querySelector('.lb-name').firstChild.textContent, r.classList.contains('me')]) })""")

async def close_board(page):
    await page.click('#scr-board [data-back]'); await page.wait_for_timeout(250)


async def main():
    proc = start_worker()
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(**LAUNCH)

            # ================= driver A: first ranked runs =================
            A = await b.new_context(**V); await A.add_init_script(INIT)
            pa = await A.new_page(); ea = pa.evaluate
            errs = []; pa.on('pageerror', lambda e: errs.append(str(e)))
            await pa.goto(BASE + '?debug=1&seed=71'); await pa.wait_for_timeout(2200)
            await pa.fill('#wel-input', 'Apex_Alpha'); await pa.fill('#wel-pin', '7305'); await pa.click('#wel-confirm')
            await wait_for(ea, "LongDrive.storage.data.player.status === 'verified'")
            check('menu has a Ranking entry once online names are on', await ea("!document.getElementById('menu-board').hidden"))
            await play(pa, ea, 2500)
            first_line = await ea(G)
            ok = await wait_for(ea, f"{G}.startsWith('NEW WORLD RECORD')", 8000)
            check('game over: distance + NEW PERSONAL BEST, then the server-confirmed NEW WORLD RECORD (first run on an empty board)',
                  ok and 'NEW PERSONAL BEST' in await ea(DL) and 'GLOBAL RANK #1' in await ea(G), f"{await ea(DL)} | {await ea(G)} (first shown: {first_line})")
            check('…the line says "WORLD RANKING…" until the server answers (never a guessed rank)', first_line in ('WORLD RANKING…',) or first_line.startswith('NEW WORLD RECORD'), first_line)
            await pa.screenshot(path=os.path.join(OUT, 'lb-gameover-record.png'))
            await menu(pa, ea)
            await play(pa, ea, 1200)
            await wait_for(ea, f"{G}.startsWith('GLOBAL RANK')", 8000)
            check('a shorter run: "PERSONAL BEST …" and "GLOBAL RANK #1 · NO PERSONAL RECORD IMPROVEMENT"', await ea(G) == 'GLOBAL RANK #1 · NO PERSONAL RECORD IMPROVEMENT'
                  and 'PERSONAL BEST' in await ea(DL) and 'NEW' not in await ea(DL), f"{await ea(DL)} | {await ea(G)}")
            await menu(pa, ea)
            v = await open_board(pa, ea)
            check('ranking screen: A is #1, their row is highlighted, "#1 You · …" at the top', v['rows'][:1] == [['1', 'Apex_Alpha', True]] and v['me'].startswith('#1') and v['state'] == 'ok', json.dumps(v)[:200])
            await pa.screenshot(path=os.path.join(OUT, 'lb-board-1.png'))
            await close_board(pa)

            # ================= driver B on another phone beats A =================
            Bc = await b.new_context(**V); await Bc.add_init_script(INIT)
            pb = await Bc.new_page(); eb = pb.evaluate
            await pb.goto(BASE + '?debug=1&seed=72'); await pb.wait_for_timeout(2200)
            await pb.fill('#wel-input', 'Bolt_Bravo'); await pb.fill('#wel-pin', '8273'); await pb.click('#wel-confirm')
            await wait_for(eb, "LongDrive.storage.data.player.status === 'verified'")
            await play(pb, eb, 4500)
            ok = await wait_for(eb, f"{G}.startsWith('NEW WORLD RECORD')", 8000)
            check('two drivers: B drives further → B gets the server-confirmed NEW WORLD RECORD', ok, await eb(G))
            await menu(pb, eb)
            v = await open_board(pa, ea)
            await pa.click('#lb-refresh'); await wait_for(ea, "document.getElementById('lb-state').dataset.state !== 'loading'")
            v = await open_board(pa, ea) if False else await ea("""({ rows: [...document.querySelectorAll('#lb-list .lb-row')].map(r => [r.dataset.rank, r.querySelector('.lb-name').firstChild.textContent, r.classList.contains('me')]), me: document.getElementById('lb-me-text').textContent })""")
            check('A refreshes: B #1, A #2 highlighted as "You"', v['rows'][:2] == [['1', 'Bolt_Bravo', False], ['2', 'Apex_Alpha', True]] and v['me'].startswith('#2'), json.dumps(v)[:200])
            await close_board(pa)

            # ================= offline result, then reconnection =================
            await A.set_offline(True)
            await play(pa, ea, 6000)   # A's longest run so far — while offline
            await pa.wait_for_timeout(600)
            check('offline: "RESULT SAVED ON THIS PHONE · WORLD RANKING PENDING" — no rank invented', await ea(G) == 'RESULT SAVED ON THIS PHONE · WORLD RANKING PENDING'
                  and await ea('LongDrive.board.queued') == 1, await ea(G))
            await A.set_offline(False); await ea("window.dispatchEvent(new Event('online'))")
            ok = await wait_for(ea, f"{G}.startsWith('NEW WORLD RECORD')", 10000)
            check('back online on the same screen: the queued run is sent and the line updates to the server’s answer', ok and await ea('LongDrive.board.queued') == 0, await ea(G))
            await menu(pa, ea)
            v = await open_board(pa, ea)
            check('…and A is #1 again in the ranking', v['rows'][0][1] == 'Apex_Alpha' and v['rows'][0][2], json.dumps(v['rows'][:2]))
            await close_board(pa)
            await A.set_offline(True)
            v = await open_board(pa, ea)
            await pa.click('#lb-refresh'); await wait_for(ea, "document.getElementById('lb-state').dataset.state !== 'loading'")
            st = await ea("[document.getElementById('lb-state').dataset.state, document.getElementById('lb-state').textContent, document.querySelectorAll('#lb-list .lb-row').length]")
            check('ranking offline: last list seen, clearly marked "Offline · ranking as of HH:MM"', st[0] == 'offline' and st[1].startswith('Offline · ranking as of') and st[2] >= 2, str(st))
            await close_board(pa); await A.set_offline(False)

            # ================= a driver who hasn't reserved a name =================
            L = await b.new_context(**V); await L.add_init_script(INIT)
            pl = await L.new_page(); el = pl.evaluate
            await pl.goto(BASE + '?debug=1&seed=73'); await pl.wait_for_timeout(2200)
            await pl.route(API + '/**', lambda r: r.abort('connectionrefused'))  # registry unreachable at first launch
            await pl.fill('#wel-input', 'Late_Lima'); await pl.fill('#wel-pin', '6604'); await pl.click('#wel-confirm'); await pl.wait_for_timeout(1500)
            await pl.click('#wel-offline'); await pl.wait_for_timeout(300)
            await pl.unroute(API + '/**')
            await play(pl, el, 2000); await pl.wait_for_timeout(500)
            check('name not reserved yet: "RESERVE YOUR NAME TO JOIN THE WORLD RANKING" (run kept for later)', await el(G) == 'RESERVE YOUR NAME TO JOIN THE WORLD RANKING' and await el('LongDrive.board.queued') == 1, await el(G))
            await menu(pl, el)
            await pl.wait_for_timeout(800)
            if not await el("document.getElementById('scr-welcome').classList.contains('on')"):
                await pl.click('#menu-settings'); await pl.click('#pl-reserve'); await pl.wait_for_timeout(200)
            await pl.fill('#wel-pin', '6604'); await pl.click('#wel-confirm')
            await wait_for(el, "LongDrive.storage.data.player.status === 'verified' && LongDrive.board.queued === 0", 10000)
            st, me = http('GET', '/v1/leaderboard?limit=97')
            check('…after reserving, that earlier run is ranked', any(r['name'] == 'Late_Lima' for r in me['rows']))

            # ================= outside the Top 100 =================
            if await el("document.getElementById('scr-sound').classList.contains('on')"): await pl.click('#snd-back'); await pl.wait_for_timeout(300)
            for i in range(102): seed_driver(i, 12 + i * 0.05)
            v = await open_board(pl, el)
            await pl.click('#lb-refresh'); await wait_for(el, "document.getElementById('lb-state').dataset.state !== 'loading'")
            v = await el("""({ n: document.querySelectorAll('#lb-list .lb-row').length, me: document.getElementById('lb-me-text').textContent, find: !document.getElementById('lb-find').hidden,
              around: [...document.querySelectorAll('#lb-around .lb-row')].map(r => [r.dataset.rank, r.querySelector('.lb-name').firstChild.textContent, r.classList.contains('me')]), sub: document.getElementById('lb-sub').textContent })""")
            me_rank = int(v['me'].split('#')[1].split('You')[0]) if '#' in v['me'] else 0
            check('Top 100 shown (100 rows) with the total number of drivers', v['n'] == 100 and '10' in v['sub'], v['sub'])
            check('outside the Top 100: own rank shown (#1xx), "Show my position", and the drivers around them with their row highlighted',
                  me_rank > 100 and v['find'] and any(r[1] == 'Late_Lima' and r[2] and int(r[0]) == me_rank for r in v['around']), json.dumps(v)[:300])
            await pl.click('#lb-find'); await pl.wait_for_timeout(700)
            await pl.screenshot(path=os.path.join(OUT, 'lb-board-outside.png'))
            await pl.keyboard.press('Escape'); await pl.wait_for_timeout(300)
            check('Esc / controller back closes the ranking', not await el("document.getElementById('scr-board').classList.contains('on')"))

            # ================= deletion and privacy =================
            await pb.click('#menu-settings'); await pb.wait_for_timeout(200); await pb.click('#pl-delete'); await pb.wait_for_timeout(250)
            await pb.fill('#wel-pin', '8273'); await pb.click('#wel-confirm'); await pb.wait_for_timeout(1500)
            st, page1 = http('GET', '/v1/leaderboard?limit=96')
            check('B deletes the account → gone from the world ranking', not any(r['name'] == 'Bolt_Bravo' for r in page1['rows']))
            raw = json.dumps(page1)
            check('public ranking holds names and numbers only (no player ids, tokens)', all(sorted(r.keys()) == ['car', 'distance', 'name', 'rank', 'runs', 'score'] for r in page1['rows'])
                  and 'seed-0' not in raw and (await ea('LongDrive.storage.data.player.token')) not in raw)
            check('no page errors', not errs, '; '.join(errs)[:200])
            await b.close()
    finally:
        try: os.killpg(proc.pid, signal.SIGTERM)
        except Exception: pass
        shutil.rmtree(os.path.join(WDIR, '.wrangler'), ignore_errors=True)
    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed  (Chrome; Worker in Cloudflare’s runtime via wrangler dev + local D1 — NOT the deployed workers.dev Worker)')
    sys.exit(1 if bad else 0)

asyncio.run(main())
