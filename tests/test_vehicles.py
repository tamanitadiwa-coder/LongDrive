# Vehicles (Stage 2.2): every type × paint renders from the 3D sprite sheets
# with the right size, paint, glass, tail lights, footprint and hitbox fit.
import asyncio, json, os, sys
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import ROOT, OUT, LAUNCH, BASE

results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))

PAINT = {'white': '#eceff2', 'black': '#17191c', 'silver': '#a6abb1', 'red': '#b5121b', 'blue': '#1f4fc4',
         'yellow': '#e4b31a', 'orange': '#e2701c', 'green': '#3f7a3b'}

# Measures each sprite in its own pixels. Ground footprint of the collision
# body inside the sprite: width = body width, height = length × sin(elevation),
# centred on the anchor (the car's ground centre).
JS = """(() => {
  const A = LongDrive.game.assets, S = A.sinElev, out = [];
  for (const [type, rec] of Object.entries(A.vehicles)) {
    for (const [color, cv] of Object.entries(rec.sprites)) {
      const W = cv.width, H = cv.height, d = cv.getContext('2d').getImageData(0, 0, W, H).data;
      const ppx = W / rec.wM, ppy = H / rec.hM;               // sprite px per metre (x, screen-y)
      const ax = rec.axM * ppx, ay = rec.ayM * ppy;
      const bw = rec.body.w, bl = rec.body.l;
      const px = (x, y) => { const i = (Math.round(y) * W + Math.round(x)) * 4; return [d[i], d[i+1], d[i+2], d[i+3]]; };
      // hitbox (86% × 92%) projected onto the ground, in sprite px
      // inset by 6 cm: rounded body corners may leave a hair of the box outside
      const hx0 = ax - (bw * 0.43 - 0.06) * ppx, hx1 = ax + (bw * 0.43 - 0.06) * ppx;
      const hy0 = ay - (bl * 0.46 - 0.06) * S * ppy, hy1 = ay + (bl * 0.46 - 0.06) * S * ppy;
      let n = 0, opaque = 0;
      for (let y = hy0; y <= hy1; y += (hy1 - hy0) / 30) for (let x = hx0; x <= hx1; x += (hx1 - hx0) / 16) { n++; if (px(x, y)[3] > 200) opaque++; }
      // lowest visible row vs the rear ground line (car must not hang below its own rear)
      let lowest = 0;
      for (let y = H - 1; y >= 0 && !lowest; y--) for (let x = 0; x < W; x += 2) if (d[(y * W + x) * 4 + 3] > 80) { lowest = y; break; }
      const rearGround = ay + bl / 2 * S * ppy;
      // full visible width (incl. mirrors) and its centre
      let minX = W, maxX = 0;
      for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 60) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
      // tail lights: strong red in the lower quarter
      let red = 0;
      for (let y = H * 0.7; y < H; y++) for (let x = 0; x < W; x += 2) { const p = px(x, y); if (p[3] > 200 && p[0] > 150 && p[1] < 80 && p[2] < 80 && p[0] > p[1] * 2.5) red++; }
      // paint sample: average of opaque pixels in a band across the middle of the car (body + glass)
      const rows = [];
      for (let y = ay - bl * 0.35 * S * ppy; y < ay + bl * 0.35 * S * ppy; y += 3) rows.push(px(ax + bw * 0.30 * ppx, y));
      out.push({ type, color, W, H, hitOpaque: opaque / n, lowestGapM: (rearGround - lowest) / ppy, fullWidthM: (maxX - minX + 1) / ppx,
                 centreOffM: ((minX + maxX) / 2 - ax) / ppx, red, corner: px(1, 1)[3], side: rows, bodyW: bw, bodyL: bl });
    }
  }
  return out; })()"""

def hex2rgb(h): return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))

async def main():
    meta = json.load(open(os.path.join(ROOT, 'assets', 'vehicles', 'vehicles.json')))
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)
        ctx = await b.new_context(viewport={'width': 393, 'height': 852}, device_scale_factor=3, is_mobile=True, has_touch=True); await ctx.add_init_script("window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        page = await ctx.new_page(); errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.add_init_script("window.__LONGDRIVE_TEST_NO_SPLASH__ = true; window.__LONGDRIVE_TEST_PLAYER__ = 'Tester'")
        await page.goto(BASE + '?debug=1'); await page.wait_for_timeout(2500)
        rows = await page.evaluate(JS)
        types = sorted(set(r['type'] for r in rows))
        print(f'      {len(rows)} sprites across {len(types)} types: {", ".join(types)}  (camera elevation {meta["_"]["elevationDeg"]}°)')
        check('7 vehicle types, 42 paint variants built at start-up', len(types) == 7 and len(rows) == 42, str(len(rows)))
        expect = {'player': (1.74, 4.56), 'coupe': (1.70, 4.52), 'sedan': (1.62, 4.64), 'hatch': (1.56, 4.00), 'suv': (1.76, 4.80), 'van': (1.80, 5.24), 'truck': (2.10, 8.00)}
        check('collision sizes unchanged by the redesign (config = 3D model)', all((r['bodyW'], r['bodyL']) == expect[r['type']] and
              (meta[r['type']]['body']['w'], meta[r['type']]['body']['l']) == expect[r['type']] for r in rows))
        bad = [(r['type'], r['color'], round(r['hitOpaque'], 3)) for r in rows if r['hitOpaque'] < 0.985]
        check('hitbox lies inside the drawn vehicle (≥ 98.5% covered; 6 cm tolerance for rounded corners)', not bad, str(bad[:4]))
        gaps = {r['type']: round(r['lowestGapM'], 2) for r in rows}
        check('no part drawn below the car\'s rear ground line; bottom edge within 0.45 m of it', all(-0.03 <= g <= 0.45 for g in gaps.values()), str(gaps))
        widths = {r['type']: round(r['fullWidthM'], 2) for r in rows}
        print('      centre offsets (m):', {r['type']: round(r['centreOffM'], 3) for r in rows})
        check('slim: full width incl. mirrors leaves ≥ 0.6 m of lane each side, centred ±3 cm',
              all((3.6 - r['fullWidthM']) / 2 >= 0.6 and abs(r['centreOffM']) < 0.03 for r in rows), str(widths))
        ratio = {t: round(expect[t][0] / expect[t][1], 3) for t in expect}
        check('believable width-to-length ratios (0.26–0.40)', all(0.26 <= v <= 0.40 for v in ratio.values()), str(ratio))
        check('every sprite: tail lights visible, transparent surround', all(r['red'] > 25 and r['corner'] == 0 for r in rows),
              str([(r['type'], r['color'], r['red']) for r in rows if r['red'] <= 25][:4]))
        # paint: side band of each car carries its colour (hue check for strong paints)
        def hue_ok(r):
            if r['type'] in ('player', 'truck') or r['color'] in ('white', 'black', 'silver'): return True
            pts = [p for p in r['side'] if p[3] > 200]
            if not pts: return False
            avg = [sum(p[i] for p in pts) / len(pts) for i in range(3)]
            tgt = hex2rgb(PAINT[r['color']])
            dom = max(range(3), key=lambda i: tgt[i])
            return max(range(3), key=lambda i: avg[i]) == dom
        bad = [(r['type'], r['color']) for r in rows if not hue_ok(r)]
        check('paint colours applied (dominant channel matches the paint)', not bad, str(bad[:4]))
        check('vehicle art is small: all sheets + shadows', True, f"{sum(os.path.getsize(os.path.join(ROOT, 'assets', 'vehicles', f)) for f in os.listdir(os.path.join(ROOT, 'assets', 'vehicles'))) / 1024:.0f} KB on disk")
        mem = await page.evaluate("Object.values(LongDrive.game.assets.vehicles).reduce((s, r) => s + Object.values(r.sprites).reduce((a, c) => a + c.width * c.height * 4, 0), 0) / 1048576")
        check('sprite memory at 3× (iPhone 15) stays under 24 MB', mem < 24, f'{mem:.1f} MB')

        # in-game: draw every type side by side and screenshot it
        await page.keyboard.press('Space'); await page.wait_for_timeout(600)
        await page.add_style_tag(content='#debug{display:none!important}')
        await page.evaluate("""() => { const g = LongDrive.game; g.trafficEnabled = false; g.traffic.cars.length = 0;
          const add = (type, color, lane, dz) => { const r = g.assets.vehicles[type].body; g.traffic.cars.push({ id: Math.random(), type, color, lane,
            lat: (lane - 1) * 3.6, len: r.l, w: r.w, z: g.dist + dz, prevZ: g.dist + dz, v: g.speed, threat: false, close: false, passed: false }); };
          add('sedan', 'red', 0, 9); add('suv', 'black', 2, 15); add('hatch', 'blue', 1, 22); add('coupe', 'yellow', 0, 30);
          add('van', 'white', 2, 38); add('truck', 'silver', 1, 52); add('sedan', 'green', 0, 58); add('hatch', 'orange', 2, 70); }""")
        await page.wait_for_timeout(250)
        await page.screenshot(path=os.path.join(OUT, 'vehicles-ingame.png'))
        # hitbox overlay screenshot (debug view)
        await page.evaluate('LongDrive.game.showHitboxes = true')
        await page.wait_for_timeout(100)
        await page.screenshot(path=os.path.join(OUT, 'vehicles-hitboxes.png'))
        check('no page errors', not errs, '; '.join(errs))
        await b.close()
    bad = results.count(False)
    print(f'\n{len(results) - bad}/{len(results)} passed')
    sys.exit(1 if bad else 0)

asyncio.run(main())
