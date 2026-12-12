#!/usr/bin/env python3
"""LongDrive mobile icons, redrawn as vectors from the web icon's geometry
(assets/icons/icon-512.png): two dashed lane lines and the lime car.

Writes into mobile/assets/icons/:
  icon.png              1024 x 1024, opaque black (iOS / store icon)
  adaptive-icon.png     1024 x 1024, transparent, artwork inside the 66% safe
                        zone (Android adaptive icon foreground; background #000)
  splash-blank.png      512 x 512, fully transparent (native splash = plain black)
"""
import os
import cairocffi as cairo

OUT = os.path.join(os.path.dirname(__file__), '..', 'mobile', 'assets', 'icons')
LINE = (184 / 255, 188 / 255, 194 / 255)
LIME = (198 / 255, 1.0, 0.0)


def rrect(cx, x, y, w, h, r):
    cx.new_sub_path()
    cx.arc(x + w - r, y + r, r, -1.5708, 0)
    cx.arc(x + w - r, y + h - r, r, 0, 1.5708)
    cx.arc(x + r, y + h - r, r, 1.5708, 3.1416)
    cx.arc(x + r, y + r, r, 3.1416, 4.7124)
    cx.close_path()


def draw(path, size, scale, bg):
    s = cairo.ImageSurface(cairo.FORMAT_ARGB32, size, size)
    cx = cairo.Context(s)
    if bg:
        cx.set_source_rgb(0, 0, 0)
        cx.paint()
    # artwork is authored on the 512 grid, centred, then scaled
    k = size / 512 * scale
    cx.translate(size / 2, size / 2)
    cx.scale(k, k)
    cx.translate(-256, -236)  # centre of the drawing (lines 62..409, car to 394)
    cx.set_source_rgb(*LINE)
    for x in (165, 336):
        for y0, y1 in ((62, 117), (159, 214), (256, 311), (353, 409)):
            rrect(cx, x, y0, 11, y1 - y0 + 1, 5.5)
    cx.fill()
    cx.set_source_rgb(*LIME)
    rrect(cx, 221, 281, 71, 114, 16)
    cx.fill()
    s.write_to_png(path)


os.makedirs(OUT, exist_ok=True)
draw(os.path.join(OUT, 'icon.png'), 1024, 1.0, True)
draw(os.path.join(OUT, 'adaptive-icon.png'), 1024, 0.62, False)
# Native splash: a fully transparent image on black, so the black launch screen
# flows straight into the TAMANY.TECH opening drawn by the app (every launch).
s = cairo.ImageSurface(cairo.FORMAT_ARGB32, 512, 512)
s.write_to_png(os.path.join(OUT, 'splash-blank.png'))
print('icons written to', os.path.normpath(OUT))
