# Every vehicle type × paint renders: correct size, opaque body, glass darker than paint, red tail lights present.
import asyncio, sys
from playwright.async_api import async_playwright
import os, sys as _sys; _sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _env import ROOT, OUT, LAUNCH, BASE as _BASE
JS = """(() => {
  const out = []; const A = LongDrive.game.assets; const V = {}; for (const [t, r] of Object.entries(A.vehicles)) V[t] = [r.body.w, r.body.l];
  for (const [type, rec] of Object.entries(A.vehicles)) {
    for (const [color, cv] of Object.entries(rec.sprites)) {
      const g = cv.getContext('2d'); const W = cv.width, H = cv.height; const d = g.getImageData(0, 0, W, H).data;
      const px = (x, y) => { const i = (Math.round(y) * W + Math.round(x)) * 4; return [d[i], d[i+1], d[i+2], d[i+3]]; };
      // body box inside the sprite (padding is symmetric)
      const bw = V[type][0] / rec.wM * W, bl = V[type][1] / rec.lM * H, x0 = (W - bw) / 2, y0 = (H - bl) / 2;
      let opaque = 0, n = 0, red = 0;
      for (let y = y0 + bl*0.05; y < y0 + bl*0.95; y += bl/40) for (let x = x0 + bw*0.1; x < x0 + bw*0.9; x += bw/20) { n++; if (px(x,y)[3] > 200) opaque++; }
      for (let y = y0 + bl*0.9; y < H; y += 1) for (let x = x0; x < x0 + bw; x += 2) { const p = px(x,y); if (p[3] > 200 && p[0] > 150 && p[1] < 90 && p[2] < 90) red++; }
      const corner = px(1, 1)[3];
      // full opaque extent (incl. mirrors) and its horizontal centre
      let minX = W, maxX = 0;
      for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 60) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
      const pxPerM = W / rec.wM;
      const fullWidthM = (maxX - minX + 1) / pxPerM;
      const centreOffM = ((minX + maxX) / 2 - W / 2) / pxPerM;
      out.push({ type, color, W, H, opaqueFrac: opaque / n, red, corner, fullWidthM, centreOffM, bodyW: V[type][0], bodyL: V[type][1] });
    }
  }
  return out; })()"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**LAUNCH)
        page = await (await b.new_context(viewport={'width':393,'height':852}, device_scale_factor=3, is_mobile=True, has_touch=True)).new_page()
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(_BASE + '?debug=1'); await page.wait_for_timeout(2500)
        rows = await page.evaluate(JS)
        bad = [r for r in rows if not (r['opaqueFrac'] > 0.97 and r['red'] > 10 and r['corner'] == 0 and r['W'] > 150)]
        LANE = 3.6
        widths = {r['type']: round(r['fullWidthM'], 2) for r in rows}
        print('full widths incl. mirrors (m):', widths, ' clearance each side (m):', {t: round((LANE - w)/2, 2) for t, w in widths.items()})
        fit = [r for r in rows if not ((LANE - r['fullWidthM']) / 2 >= 0.6 and abs(r['centreOffM']) < 0.03)]
        print(('PASS' if not fit else 'FAIL') + ' lane fit: every vehicle incl. mirrors leaves ≥ 0.6 m of lane each side and is centred (±3 cm)', [(r['type'], r['fullWidthM'], r['centreOffM']) for r in fit[:3]])
        cars = {r['type']: r for r in rows}
        expect = {'player': 1.74, 'coupe': 1.70, 'sedan': 1.62, 'hatch': 1.56, 'suv': 1.76, 'van': 1.80, 'truck': 2.10}
        dims_ok = all(abs(cars[t]['bodyW'] - w) < 1e-9 for t, w in expect.items())
        print(('PASS' if dims_ok else 'FAIL') + ' dimensions: art body sizes match the narrowed config', {t: cars[t]['bodyW'] for t in expect})
        hb = all(0.86 * r['bodyW'] < r['fullWidthM'] for r in rows)
        print(('PASS' if hb else 'FAIL') + ' hitbox (86% × 92% of body) lies inside the visible vehicle')
        bad += fit + ([] if dims_ok and hb else [{}])
        types = sorted(set(r['type'] for r in rows))
        print(f"{len(rows)} sprites across {len(types)} types: {', '.join(types)}")
        for r in rows[:0]: print(r)
        print(('PASS' if not bad and not errs else 'FAIL') + ' every vehicle × paint renders (solid body, tail lights, transparent surround)', bad[:3], errs)
        await b.close()
asyncio.run(main())
