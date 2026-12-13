#!/usr/bin/env python3
"""LongDrive — rasterises assets/scenery/*.svg for the mobile app's Skia tests.

The app rasterises the scenery SVGs with Skia on the phone. Under Jest, Skia
runs as CanvasKit, whose SVG reader needs a browser DOM, so the tests load
PNGs made here instead, at the sizes the app uses for a 3x phone (768 px
palms/trees, 512 px rocks/bushes, 64 px shadow silhouettes).

  python3 tools/raster-scenery-for-tests.py /tmp/scenery
  LONGDRIVE_SCENERY_PNG=/tmp/scenery npx jest      (in mobile/)
Needs: pip install cairosvg pillow
"""
import glob, os, sys
import cairosvg
from PIL import Image

out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/longdrive-scenery'
os.makedirs(out, exist_ok=True)
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'scenery')
for f in sorted(glob.glob(os.path.join(root, '*.svg'))):
    n = os.path.basename(f)[:-4]
    size = 768 if n.startswith(('palm', 'tree')) else 512
    cairosvg.svg2png(url=f, write_to=os.path.join(out, f'{n}.png'), output_width=size, output_height=size)
    im = Image.open(os.path.join(out, f'{n}.png')).convert('RGBA').resize((64, 64), Image.LANCZOS)
    sh = Image.new('RGBA', (64, 64), (0, 0, 0, 0)); sh.putalpha(im.split()[3]); sh.save(os.path.join(out, f'{n}-shadow.png'))
print('scenery PNGs in', out)
