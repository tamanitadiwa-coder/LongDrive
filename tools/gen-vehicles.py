"""LongDrive vehicle art generator (v2 — layered illustrations).

Writes assets/vehicles/<type>.svg. Run:  python tools/gen-vehicles.py assets

Conventions
- Top-down plan view, front pointing UP (y = 0 is the nose).
- 1 SVG unit = 2 cm. The BODY box is exactly w × l units, matching the
  physical sizes in js/config.js (so collision boxes keep matching).
- The camera sits behind the cars, so each vehicle also shows its rear
  face as a band just below the plan (tail lights, bumper, diffuser).
- Paint colour is the token {{BODY}}; every tone (shade, highlight) is an
  overlay, so one file recolours cleanly into any paint.
- Light comes from the upper left (matches the scene's shadows).
- All designs are original; no badges, logos or copied styling.
"""
import os, sys, math

OUT = sys.argv[1] if len(sys.argv) > 1 else 'assets'
os.makedirs(f'{OUT}/vehicles', exist_ok=True)

SIDE_PAD = 8      # room for mirrors / tyres
VERT_PAD = 16     # room for the rear face band (kept symmetric so the body stays centred)


def f(v):
    s = f'{v:.2f}'.rstrip('0').rstrip('.')
    return '0' if s in ('-0', '') else s


def smooth_closed(points, tension=1.0):
    """Closed Catmull-Rom spline through points → cubic Bézier path."""
    n = len(points)
    d = f'M {f(points[0][0])} {f(points[0][1])} '
    for i in range(n):
        p0, p1, p2, p3 = points[i - 1], points[i], points[(i + 1) % n], points[(i + 2) % n]
        c1 = (p1[0] + (p2[0] - p0[0]) / 6 * tension, p1[1] + (p2[1] - p0[1]) / 6 * tension)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6 * tension, p2[1] - (p3[1] - p1[1]) / 6 * tension)
        d += f'C {f(c1[0])} {f(c1[1])} {f(c2[0])} {f(c2[1])} {f(p2[0])} {f(p2[1])} '
    return d + 'Z'


def mirror_outline(w, l, profile, y_off=0.0):
    """profile: [(yFrac, halfWidthFrac)] for the right side, front → rear."""
    c = w / 2
    hw = w / 2
    right = [(c + hw * x, y_off + l * y) for y, x in profile]
    left = [(c - hw * x, y_off + l * y) for y, x in reversed(profile)]
    return [(c, y_off + l * profile[0][0] - 0.6)] + right + [(c, y_off + l * profile[-1][0] + 0.4)] + left


def poly(points):
    return 'M ' + ' L '.join(f'{f(x)} {f(y)}' for x, y in points) + ' Z'


def defs(uid):
    return f'''<defs>
  <!-- paint shading: sides fall away into shadow, crown catches light (sun upper-left) -->
  <linearGradient id="{uid}sx" x1="0" x2="1">
    <stop offset="0" stop-color="#000" stop-opacity=".42"/>
    <stop offset=".09" stop-color="#000" stop-opacity=".12"/>
    <stop offset=".27" stop-color="#fff" stop-opacity=".24"/>
    <stop offset=".42" stop-color="#fff" stop-opacity=".08"/>
    <stop offset=".72" stop-color="#000" stop-opacity=".06"/>
    <stop offset=".92" stop-color="#000" stop-opacity=".28"/>
    <stop offset="1" stop-color="#000" stop-opacity=".58"/>
  </linearGradient>
  <linearGradient id="{uid}sy" x1="0" x2="0" y1="0" y2="1">
    <stop offset="0" stop-color="#fff" stop-opacity=".10"/>
    <stop offset=".35" stop-color="#fff" stop-opacity="0"/>
    <stop offset=".8" stop-color="#000" stop-opacity=".06"/>
    <stop offset="1" stop-color="#000" stop-opacity=".22"/>
  </linearGradient>
  <radialGradient id="{uid}spec" cx=".5" cy=".5" r=".5">
    <stop offset="0" stop-color="#fff" stop-opacity=".55"/>
    <stop offset=".6" stop-color="#fff" stop-opacity=".12"/>
    <stop offset="1" stop-color="#fff" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="{uid}glass" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#3a4550"/>
    <stop offset=".35" stop-color="#141a20"/>
    <stop offset="1" stop-color="#06080a"/>
  </linearGradient>
  <linearGradient id="{uid}glassR" x1="0" y1="1" x2="1" y2="0">
    <stop offset="0" stop-color="#2b343c"/>
    <stop offset=".5" stop-color="#0d1115"/>
    <stop offset="1" stop-color="#05070a"/>
  </linearGradient>
  <linearGradient id="{uid}roofG" x1="0" x2="1">
    <stop offset="0" stop-color="#000" stop-opacity=".28"/>
    <stop offset=".35" stop-color="#fff" stop-opacity=".16"/>
    <stop offset=".6" stop-color="#fff" stop-opacity=".04"/>
    <stop offset="1" stop-color="#000" stop-opacity=".34"/>
  </linearGradient>
  <linearGradient id="{uid}face" x1="0" x2="0" y1="0" y2="1">
    <stop offset="0" stop-color="#000" stop-opacity=".18"/>
    <stop offset="1" stop-color="#000" stop-opacity=".5"/>
  </linearGradient>
  <linearGradient id="{uid}tail" x1="0" x2="0" y1="0" y2="1">
    <stop offset="0" stop-color="#ff4a3d"/>
    <stop offset=".5" stop-color="#c8101a"/>
    <stop offset="1" stop-color="#6e070c"/>
  </linearGradient>
  <linearGradient id="{uid}tyre" x1="0" x2="1">
    <stop offset="0" stop-color="#050505"/>
    <stop offset=".5" stop-color="#1b1c1e"/>
    <stop offset="1" stop-color="#050505"/>
  </linearGradient>
  <filter id="{uid}b1" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1"/></filter>
  <filter id="{uid}b2" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.2"/></filter>
  <filter id="{uid}b4" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="4"/></filter>
</defs>'''


def vehicle(name, w, l, spec):
    """Builds one car from a spec dict. See the calls at the bottom."""
    uid = name[:2]
    c, hw = w / 2, w / 2
    P = spec['profile']
    outline_pts = mirror_outline(w, l, P)
    body = smooth_closed(outline_pts)
    inner = smooth_closed(mirror_outline(w * 0.9, l * 0.965, P, l * 0.0175), 1.0)
    inner = inner  # computed in its own coordinate frame (centred below)
    shift = w * 0.05
    out = []
    A = out.append

    # ---------- wheels (behind the body; edges peek out at the arches) ----------
    tw, tl = spec.get('tyreW', 9), l * spec.get('tyreL', 0.155)
    for ay in spec['axles']:
        for sx in (-1, 1):
            x = c + sx * (hw - tw / 2 + spec.get('tyreOut', 1.6))
            A(f'<rect x="{f(x - tw/2)}" y="{f(l*ay - tl/2)}" width="{f(tw)}" height="{f(tl)}" rx="{f(tw*0.4)}" fill="url(#{uid}tyre)"/>')
            A(f'<rect x="{f(x - tw/2 + (1.0 if sx < 0 else tw - 2.2))}" y="{f(l*ay - tl/2 + 2)}" width="1.2" height="{f(tl - 4)}" rx=".6" fill="#4a4e53"/>')
            for k in range(1, 6):  # tread blocks
                A(f'<line x1="{f(x - tw/2 + 0.8)}" y1="{f(l*ay - tl/2 + k*tl/6)}" x2="{f(x + tw/2 - 0.8)}" y2="{f(l*ay - tl/2 + k*tl/6)}" stroke="#000" stroke-opacity=".5" stroke-width=".7"/>')

    # ---------- ambient occlusion under the car ----------
    A(f'<path d="{body}" fill="#000" opacity=".55" filter="url(#{uid}b2)" transform="translate(0 1.5)"/>')

    # ---------- rear face (seen from the chase camera) ----------
    band = spec.get('band', 9)
    rw0, rw1 = spec.get('faceW', (0.86, 0.80))
    fy0 = l - 3
    fy1 = l + band
    face = (f'M {f(c - hw*rw0)} {f(fy0)} L {f(c + hw*rw0)} {f(fy0)} '
            f'Q {f(c + hw*rw0 + 1)} {f(fy0 + 1)} {f(c + hw*rw0 - 0.6)} {f(fy0 + 3)} '
            f'L {f(c + hw*rw1)} {f(fy1 - 2.5)} Q {f(c + hw*rw1 - 0.4)} {f(fy1)} {f(c + hw*rw1 - 3)} {f(fy1)} '
            f'L {f(c - hw*rw1 + 3)} {f(fy1)} Q {f(c - hw*rw1 + 0.4)} {f(fy1)} {f(c - hw*rw1)} {f(fy1 - 2.5)} '
            f'L {f(c - hw*rw0 + 0.6)} {f(fy0 + 3)} Q {f(c - hw*rw0 - 1)} {f(fy0 + 1)} {f(c - hw*rw0)} {f(fy0)} Z')
    for sx in (-1, 1):
        x = c + sx * (hw - tw * 0.62)
        A(f'<rect x="{f(x - tw/2)}" y="{f(fy0 + band*0.25)}" width="{f(tw)}" height="{f(fy1 - fy0 - band*0.25 + 1.8)}" rx="2.2" fill="url(#{uid}tyre)"/>')
        A(f'<rect x="{f(x - tw/2 + 1.4)}" y="{f(fy0 + band*0.25)}" width="{f(tw - 2.8)}" height="{f(fy1 - fy0 - band*0.25 + 1.2)}" rx="1.6" fill="none" stroke="#000" stroke-opacity=".5" stroke-width=".6" stroke-dasharray="1.2 1.2"/>')
    A(f'<path d="{face}" fill="{{{{BODY}}}}"/>')
    A(f'<path d="{face}" fill="url(#{uid}face)"/>')
    # diffuser / lower bumper
    dy = fy0 + band * 0.62
    A(f'<rect x="{f(c - hw*rw1*0.92)}" y="{f(dy)}" width="{f(hw*rw1*1.84)}" height="{f(fy1 - dy - 0.4)}" rx="1.6" fill="#0c0d0f"/>')
    if spec.get('diffuser'):
        for i in range(-3, 4):
            A(f'<rect x="{f(c + i*4.2 - 0.5)}" y="{f(dy + 0.6)}" width="1" height="{f(fy1 - dy - 1.6)}" fill="#2a2d31"/>')
    # number-plate recess (blank — no text, no branding)
    if spec.get('plate', True):
        A(f'<rect x="{f(c - 9)}" y="{f(fy0 + band*0.22)}" width="18" height="{f(band*0.34)}" rx=".8" fill="#cfd3d7" opacity=".85"/>')
        A(f'<rect x="{f(c - 9)}" y="{f(fy0 + band*0.22)}" width="18" height="{f(band*0.34)}" rx=".8" fill="none" stroke="#000" stroke-opacity=".35" stroke-width=".6"/>')
    # exhausts
    for ex in spec.get('exhausts', []):
        A(f'<ellipse cx="{f(c + ex*hw)}" cy="{f(fy1 - 2.4)}" rx="2.6" ry="1.6" fill="#45484d"/>')
        A(f'<ellipse cx="{f(c + ex*hw)}" cy="{f(fy1 - 2.3)}" rx="1.7" ry="0.95" fill="#050505"/>')
    # rear-face tail lights
    tf = spec.get('tailFace', 'bar')
    ty = fy0 + 0.6
    if tf == 'bar':
        A(f'<rect x="{f(c - hw*rw0*0.9)}" y="{f(ty)}" width="{f(hw*rw0*1.8)}" height="2.4" rx="1.2" fill="url(#{uid}tail)"/>')
        A(f'<rect x="{f(c - hw*rw0*0.88)}" y="{f(ty + 0.5)}" width="{f(hw*rw0*1.76)}" height=".8" rx=".4" fill="#ffb3a8" opacity=".9"/>')
    else:
        for sx in (-1, 1):
            x0 = c + sx * hw * rw0 * 0.62
            A(f'<rect x="{f(x0 - hw*0.2)}" y="{f(ty)}" width="{f(hw*0.4)}" height="3.2" rx="1.2" fill="url(#{uid}tail)"/>')
            A(f'<rect x="{f(x0 - hw*0.17)}" y="{f(ty + 0.8)}" width="{f(hw*0.34)}" height=".8" rx=".4" fill="#ffb3a8" opacity=".85"/>')
    A(f'<path d="{face}" fill="none" stroke="#fff" stroke-opacity=".10" stroke-width=".7"/>')

    # ---------- body ----------
    A(f'<path d="{body}" fill="{{{{BODY}}}}"/>')
    A(f'<path d="{body}" fill="url(#{uid}sx)"/>')
    A(f'<path d="{body}" fill="url(#{uid}sy)"/>')
    # shoulder crease: a soft light line inset from the outline (left side brighter)
    A(f'<path d="{inner}" transform="translate({f(shift)} 0)" fill="none" stroke="#fff" stroke-opacity=".22" stroke-width="1.1" filter="url(#{uid}b1)"/>')

    # ---------- gloss: clear-coat reflections (sun upper-left) ----------
    A(f'<g clip-path="url(#{uid}bodyc)">'
      f'<path d="M {f(c - hw*1.0)} {f(l*0.07)} L {f(c + hw*0.15)} {f(l*0.015)} L {f(c + hw*0.55)} {f(l*0.1)} L {f(c - hw*0.55)} {f(l*0.21)} Z" fill="#fff" opacity=".13" filter="url(#{uid}b2)"/>'
      f'<path d="M {f(c - hw*0.95)} {f(l*0.84)} L {f(c + hw*0.3)} {f(l*0.8)} L {f(c + hw*0.6)} {f(l*0.86)} L {f(c - hw*0.6)} {f(l*0.93)} Z" fill="#fff" opacity=".09" filter="url(#{uid}b2)"/>'
      f'<rect x="{f(c - hw*1.02)}" y="0" width="{f(hw*0.2)}" height="{f(l)}" fill="#fff" opacity=".10" filter="url(#{uid}b2)"/>'
      f'<rect x="{f(c + hw*0.84)}" y="0" width="{f(hw*0.2)}" height="{f(l)}" fill="#000" opacity=".16" filter="url(#{uid}b2)"/>'
      f'</g>')
    # SUV-style dark wheel-arch cladding and sills
    if spec.get('cladding'):
        A(f'<g clip-path="url(#{uid}bodyc)">')
        for ay in spec['axles']:
            for sx in (-1, 1):
                A(f'<ellipse cx="{f(c + sx*hw)}" cy="{f(l*ay)}" rx="{f(hw*0.17)}" ry="{f(l*0.088)}" fill="#16181b"/>')
        for sx in (-1, 1):
            A(f'<rect x="{f(c + sx*hw - (2.6 if sx > 0 else 0))}" y="{f(l*spec["axles"][0])}" width="2.6" height="{f(l*(spec["axles"][1]-spec["axles"][0]))}" fill="#16181b"/>')
        A('</g>')

    # ---------- wheel-arch volume ----------
    for ay in spec['axles']:
        A(f'<ellipse cx="{f(c - hw*0.74)}" cy="{f(l*ay)}" rx="{f(hw*0.2)}" ry="{f(l*0.075)}" fill="url(#{uid}spec)" opacity=".55"/>')
        A(f'<ellipse cx="{f(c + hw*0.8)}" cy="{f(l*ay + 2)}" rx="{f(hw*0.16)}" ry="{f(l*0.07)}" fill="#000" opacity=".07" filter="url(#{uid}b2)"/>')

    # ---------- bonnet ----------
    ws0 = spec['cabin'][0]
    if spec.get('bonnetLines', True):
        for sx in (-1, 1):
            x0 = c + sx * hw * 0.34
            A(f'<path d="M {f(x0)} {f(l*0.045)} C {f(x0 + sx*1.5)} {f(l*0.12)} {f(x0 + sx*2.4)} {f(l*(ws0-0.06))} {f(x0 + sx*2.8)} {f(l*(ws0-0.01))}" '
              f'fill="none" stroke="{"#fff" if sx < 0 else "#000"}" stroke-opacity="{".2" if sx < 0 else ".16"}" stroke-width=".9"/>')
    if spec.get('vents'):
        for sx in (-1, 1):
            vx = c + sx * hw * 0.2
            A(f'<path d="M {f(vx - 4)} {f(l*0.16)} L {f(vx + 4)} {f(l*0.16)} L {f(vx + 3)} {f(l*0.205)} L {f(vx - 3)} {f(l*0.205)} Z" fill="#0b0c0e" opacity=".85"/>')
            for k in range(3):
                yy = l * (0.168 + k * 0.012)
                A(f'<line x1="{f(vx - 3.2)}" y1="{f(yy)}" x2="{f(vx + 3.2)}" y2="{f(yy)}" stroke="#2c2f33" stroke-width=".6"/>')
    # bonnet centre ridge catches the light
    A(f'<path d="M {f(c - 1.2)} {f(l*0.04)} Q {f(c - 1.6)} {f(l*ws0*0.6)} {f(c - 1.2)} {f(l*ws0 - 4)}" fill="none" stroke="#fff" stroke-opacity=".18" stroke-width="2.2" filter="url(#{uid}b1)"/>')
    # front bumper split + grille
    A(f'<path d="M {f(c - hw*0.82)} {f(l*0.05)} Q {f(c)} {f(l*0.032)} {f(c + hw*0.82)} {f(l*0.05)}" fill="none" stroke="#000" stroke-opacity=".22" stroke-width=".7"/>')
    gr = spec.get('grille', 'slim')
    gw = {'slim': 0.42, 'wide': 0.62, 'tall': 0.56}[gr]
    gh = {'slim': 2.0, 'wide': 2.6, 'tall': 3.6}[gr]
    A(f'<rect x="{f(c - hw*gw)}" y="{f(l*0.028)}" width="{f(hw*gw*2)}" height="{f(gh)}" rx="{f(gh/2)}" fill="#0b0c0e"/>')
    for k in range(1, 6):
        xx = c - hw*gw + k * hw*gw*2/6
        A(f'<line x1="{f(xx)}" y1="{f(l*0.028 + 0.4)}" x2="{f(xx)}" y2="{f(l*0.028 + gh - 0.4)}" stroke="#2b2e33" stroke-width=".55"/>')
    # front intake (visible lip of the nose)
    A(f'<path d="M {f(c - hw*0.44)} {f(l*0.012)} Q {f(c)} {f(-0.6)} {f(c + hw*0.44)} {f(l*0.012)} L {f(c + hw*0.38)} {f(l*0.026)} Q {f(c)} {f(l*0.016)} {f(c - hw*0.38)} {f(l*0.026)} Z" fill="#0b0c0e" opacity=".9"/>')
    # specular highlight on the bonnet (sun upper-left)
    A(f'<ellipse cx="{f(c - hw*0.22)}" cy="{f(l*ws0*0.5)}" rx="{f(hw*0.28)}" ry="{f(l*ws0*0.34)}" fill="url(#{uid}spec)" opacity=".55"/>')

    # ---------- headlights ----------
    for sx in (-1, 1):
        x_in, x_out = c + sx * hw * 0.42, c + sx * hw * 0.9
        y_in, y_out = l * 0.022, l * spec.get('headY', 0.06)
        hl = (f'M {f(x_in)} {f(y_in)} Q {f((x_in + x_out)/2)} {f(y_in - 1)} {f(x_out)} {f(y_out - 2.5)} '
              f'L {f(x_out - sx*1.6)} {f(y_out + 1.5)} Q {f((x_in + x_out)/2)} {f(y_in + 3.2)} {f(x_in)} {f(y_in + 2.6)} Z')
        A(f'<path d="{hl}" fill="#15181b"/>')
        A(f'<path d="M {f(x_in + sx*1)} {f(y_in + 0.9)} Q {f((x_in + x_out)/2)} {f(y_in + 0.1)} {f(x_out - sx*1.2)} {f(y_out - 2)}" fill="none" stroke="#f4f8ff" stroke-width="1.3" stroke-linecap="round"/>')
        A(f'<path d="{hl}" fill="#e9f2ff" opacity=".35" filter="url(#{uid}b1)"/>')

    # ---------- mirrors ----------
    my = l * (ws0 + 0.012)
    for sx in (-1, 1):
        bx = c + sx * hw * spec.get('mirrorBase', 0.86)
        tx = c + sx * (hw + 4.6)
        m = f'M {f(bx)} {f(my - 1.6)} Q {f(tx)} {f(my - 3.4)} {f(tx + sx*0.4)} {f(my + 0.6)} Q {f(tx - sx*1)} {f(my + 2.8)} {f(bx)} {f(my + 2.4)} Z'
        A(f'<path d="{m}" fill="#000" opacity=".4" filter="url(#{uid}b1)" transform="translate(1 1)"/>')
        A(f'<path d="{m}" fill="{{{{BODY}}}}"/>')
        A(f'<path d="{m}" fill="#000" fill-opacity=".18"/>')
        A(f'<path d="M {f(tx - sx*2.2)} {f(my + 1.6)} L {f(tx + sx*0.2)} {f(my + 0.4)}" stroke="#9fb0bd" stroke-width="1" stroke-linecap="round"/>')

    # ---------- greenhouse (glass) ----------
    ws0, ws1, rf1, rg1 = spec['cabin']
    wb, wr, wrr = spec['cabinW']           # half-width fractions: windscreen base, roof, rear-glass base
    bow = spec.get('bow', 1.0)
    gh_pts = [
        (c, l * ws0 - 5.5 * bow),
        (c + hw * wb * 0.62, l * ws0 - 3.2 * bow), (c + hw * wb, l * ws0 + 2.2),
        (c + hw * (wr + 0.07), l * ws1 + 1), (c + hw * (wr + 0.11), l * (ws1 + rf1) / 2), (c + hw * (wr + 0.07), l * rf1 - 1),
        (c + hw * wrr, l * rg1 - 2.2), (c + hw * wrr * 0.62, l * rg1 + 2.2 * bow),
        (c, l * rg1 + 3.6 * bow),
        (c - hw * wrr * 0.62, l * rg1 + 2.2 * bow), (c - hw * wrr, l * rg1 - 2.2),
        (c - hw * (wr + 0.07), l * rf1 - 1), (c - hw * (wr + 0.11), l * (ws1 + rf1) / 2), (c - hw * (wr + 0.07), l * ws1 + 1),
        (c - hw * wb, l * ws0 + 2.2), (c - hw * wb * 0.62, l * ws0 - 3.2 * bow),
    ]
    gh = smooth_closed(gh_pts, 0.9)
    A(f'<path d="{gh}" fill="#000" opacity=".38" filter="url(#{uid}b2)" transform="translate(2.6 3)"/>')
    A(f'<clipPath id="{uid}ghc"><path d="{gh}"/></clipPath>')
    A(f'<path d="{gh}" fill="url(#{uid}glass)"/>')
    if spec.get('chrome'):
        A(f'<path d="{gh}" fill="none" stroke="#d9dee3" stroke-opacity=".55" stroke-width=".9"/>')
    # rear glass slightly different tone
    A(f'<g clip-path="url(#{uid}ghc)"><rect x="0" y="{f(l*rf1)}" width="{f(w)}" height="{f(l*(rg1-rf1)+4)}" fill="url(#{uid}glassR)"/>'
      # sky reflections: soft diagonal bands across windscreen and rear glass
      f'<path d="M {f(c - hw*0.9)} {f(l*ws0 + 6)} L {f(c - hw*0.15)} {f(l*ws0 - 2)} L {f(c + hw*0.05)} {f(l*ws0 - 2)} L {f(c - hw*0.7)} {f(l*ws1 + 2)} Z" fill="#cfe3f2" opacity=".18"/>'
      f'<path d="M {f(c + hw*0.1)} {f(l*ws0 + 1)} L {f(c + hw*0.25)} {f(l*ws0)} L {f(c - hw*0.2)} {f(l*ws1)} L {f(c - hw*0.32)} {f(l*ws1)} Z" fill="#cfe3f2" opacity=".09"/>'
      f'<path d="M {f(c - hw*0.75)} {f(l*rg1)} L {f(c - hw*0.35)} {f(l*rf1)} L {f(c - hw*0.15)} {f(l*rf1)} L {f(c - hw*0.5)} {f(l*rg1)} Z" fill="#cfe3f2" opacity=".12"/>'
      f'</g>')
    # A / C pillars (body colour framing the glass)
    for sx in (-1, 1):
        a_pil = f'M {f(c + sx*hw*wb*0.97)} {f(l*ws0 + 2.2)} Q {f(c + sx*hw*(wr + 0.1))} {f(l*ws0 + (l*(ws1 - ws0))*0.45)} {f(c + sx*hw*(wr + 0.03))} {f(l*ws1 + 2.5)}'
        c_pil = f'M {f(c + sx*hw*(wr + 0.03))} {f(l*rf1 - 2.5)} Q {f(c + sx*hw*(wr + 0.08))} {f(l*rf1 + (l*(rg1 - rf1))*0.5)} {f(c + sx*hw*wrr*0.97)} {f(l*rg1 - 2.2)}'
        for d_, wdt in ((a_pil, 2.2), (c_pil, spec.get('cPillar', 3))):
            A(f'<g clip-path="url(#{uid}ghc)"><path d="{d_}" fill="none" stroke="{{{{BODY}}}}" stroke-width="{f(wdt*2)}" stroke-linecap="round"/>'
              f'<path d="{d_}" fill="none" stroke="#000" stroke-opacity=".24" stroke-width="{f(wdt*2)}" stroke-linecap="round"/></g>')
        # B-pillar across the side glass
        by = l * (ws1 + (rf1 - ws1) * spec.get('bPillar', 0.48))
        A(f'<line x1="{f(c + sx*hw*wr)}" y1="{f(by)}" x2="{f(c + sx*hw*(wr + 0.1))}" y2="{f(by)}" stroke="#05070a" stroke-width="1.8"/>')

    # ---------- roof ----------
    roof_pts = [
        (c, l * ws1 - 1.6 * bow),
        (c + hw * wr * 0.7, l * ws1 + 0.2), (c + hw * wr, l * ws1 + 3.4),
        (c + hw * (wr + 0.03), l * (ws1 + rf1) / 2), (c + hw * wr, l * rf1 - 3.4),
        (c + hw * wr * 0.7, l * rf1 - 0.2), (c, l * rf1 + 1.8 * bow),
        (c - hw * wr * 0.7, l * rf1 - 0.2), (c - hw * wr, l * rf1 - 3.4),
        (c - hw * (wr + 0.03), l * (ws1 + rf1) / 2), (c - hw * wr, l * ws1 + 3.4), (c - hw * wr * 0.7, l * ws1 + 0.2),
    ]
    roof = smooth_closed(roof_pts, 0.9)
    roof_fill = spec.get('roofFill', '{{BODY}}')
    A(f'<path d="{roof}" fill="{roof_fill}"/>')
    A(f'<path d="{roof}" fill="url(#{uid}roofG)"/>')
    if spec.get('glassRoof'):
        gr = smooth_closed([(x * 0.92 + c * 0.08, y * 0.96 + (l * (ws1 + rf1) / 2) * 0.04) for x, y in roof_pts], 0.9)
        A(f'<path d="{gr}" fill="url(#{uid}glass)" opacity=".95"/>')
        A(f'<path d="M {f(c - hw*wr*0.7)} {f(l*ws1 + 5)} L {f(c - hw*wr*0.25)} {f(l*ws1 + 3)} L {f(c - hw*wr*0.6)} {f(l*rf1 - 4)} L {f(c - hw*wr*0.85)} {f(l*rf1 - 6)} Z" fill="#d8ecf8" opacity=".13"/>')
    if spec.get('sunroof'):
        sy0, sy1 = l * (ws1 + 0.03), l * (ws1 + 0.03 + (rf1 - ws1) * 0.38)
        A(f'<rect x="{f(c - hw*wr*0.62)}" y="{f(sy0)}" width="{f(hw*wr*1.24)}" height="{f(sy1 - sy0)}" rx="2" fill="url(#{uid}glass)"/>')
    if spec.get('rails'):
        for sx in (-1, 1):
            A(f'<rect x="{f(c + sx*hw*wr*0.86 - 1.3)}" y="{f(l*ws1 + 3)}" width="2.6" height="{f(l*(rf1 - ws1) - 6)}" rx="1.3" fill="#1a1c1f"/>')
            A(f'<rect x="{f(c + sx*hw*wr*0.86 - 0.5)}" y="{f(l*ws1 + 4)}" width=".8" height="{f(l*(rf1 - ws1) - 8)}" rx=".4" fill="#8c9197"/>')
    if spec.get('fin'):
        A(f'<path d="M {f(c - 1.8)} {f(l*rf1 - 2)} Q {f(c)} {f(l*rf1 - 9)} {f(c + 1.8)} {f(l*rf1 - 2)} Z" fill="#141517"/>')
    # roof specular
    A(f'<ellipse cx="{f(c - hw*wr*0.35)}" cy="{f(l*(ws1 + rf1)/2)}" rx="{f(hw*wr*0.32)}" ry="{f(l*(rf1 - ws1)*0.36)}" fill="url(#{uid}spec)" opacity=".4"/>')

    # ---------- doors ----------
    for sx in (-1, 1):
        ex = c + sx * hw * (wr + 0.2)
        ox = c + sx * hw * 0.97
        for frac in spec.get('doorSeams', (0.0, 0.5, 1.0)):
            yy = l * (ws1 + (rf1 - ws1) * frac)
            A(f'<line x1="{f(ex)}" y1="{f(yy)}" x2="{f(ox)}" y2="{f(yy + 0.6)}" stroke="#000" stroke-opacity=".28" stroke-width=".55"/>')
        for frac in spec.get('handles', (0.3, 0.8)):
            yy = l * (ws1 + (rf1 - ws1) * frac)
            A(f'<rect x="{f(c + sx*hw*0.9 - 1)}" y="{f(yy)}" width="2" height="3.2" rx=".8" fill="#000" fill-opacity=".3"/>')
    if spec.get('sideIntake'):
        for sx in (-1, 1):
            yy = l * (spec['axles'][1] - 0.12)
            A(f'<path d="M {f(c + sx*hw*0.98)} {f(yy)} Q {f(c + sx*hw*0.86)} {f(yy + 4)} {f(c + sx*hw*0.97)} {f(yy + 10)} L {f(c + sx*hw*1.0)} {f(yy + 7)} Z" fill="#0a0b0d" opacity=".85"/>')

    # ---------- rear deck ----------
    deck_y = l * rg1
    A(f'<path d="M {f(c - hw*0.78)} {f(deck_y + 2.5)} Q {f(c)} {f(deck_y + 1)} {f(c + hw*0.78)} {f(deck_y + 2.5)}" fill="none" stroke="#000" stroke-opacity=".22" stroke-width=".7"/>')
    # tail lights on the top surface
    tt = spec.get('tailTop', 'bar')
    yT = l * 0.972
    if tt == 'bar':
        A(f'<path d="M {f(c - hw*0.88)} {f(yT - 1)} Q {f(c)} {f(yT - 2.6)} {f(c + hw*0.88)} {f(yT - 1)} L {f(c + hw*0.86)} {f(yT + 1.6)} Q {f(c)} {f(yT)} {f(c - hw*0.86)} {f(yT + 1.6)} Z" fill="url(#{uid}tail)"/>')
        A(f'<path d="M {f(c - hw*0.84)} {f(yT - 0.2)} Q {f(c)} {f(yT - 1.8)} {f(c + hw*0.84)} {f(yT - 0.2)}" fill="none" stroke="#ffb4a6" stroke-width=".6"/>')
    else:
        for sx in (-1, 1):
            x0 = c + sx * hw * 0.62
            if tt == 'L':
                A(f'<path d="M {f(x0 - sx*hw*0.16)} {f(yT - 1.4)} L {f(x0 + sx*hw*0.28)} {f(yT - 2.8)} L {f(x0 + sx*hw*0.3)} {f(yT - 9)} L {f(x0 + sx*hw*0.36)} {f(yT - 9)} L {f(x0 + sx*hw*0.34)} {f(yT + 1.6)} L {f(x0 - sx*hw*0.16)} {f(yT + 1.6)} Z" fill="url(#{uid}tail)"/>')
            else:  # vertical clusters (hatch / SUV)
                A(f'<rect x="{f(x0 + sx*hw*0.16 - 2.2)}" y="{f(yT - 9)}" width="4.4" height="{f(10.6)}" rx="1.6" fill="url(#{uid}tail)"/>')
                A(f'<rect x="{f(x0 + sx*hw*0.16 - 0.6)}" y="{f(yT - 7.5)}" width="1.2" height="7.6" rx=".6" fill="#ffb4a6" opacity=".9"/>')
    # spoilers
    sp = spec.get('spoiler')
    if sp == 'wing':
        sy = l * 0.93
        A(f'<rect x="{f(c - hw*0.84)}" y="{f(sy + 1.4)}" width="{f(hw*1.68)}" height="4.4" rx="1.6" fill="#000" opacity=".35" filter="url(#{uid}b1)"/>')
        A(f'<path d="M {f(c - hw*0.84)} {f(sy)} Q {f(c)} {f(sy - 1.6)} {f(c + hw*0.84)} {f(sy)} L {f(c + hw*0.84)} {f(sy + 3.6)} Q {f(c)} {f(sy + 2.2)} {f(c - hw*0.84)} {f(sy + 3.6)} Z" fill="#131416"/>')
        A(f'<path d="M {f(c - hw*0.8)} {f(sy + 0.5)} Q {f(c)} {f(sy - 1)} {f(c + hw*0.8)} {f(sy + 0.5)}" fill="none" stroke="#5b6066" stroke-width=".7"/>')
    elif sp == 'lip':
        A(f'<path d="M {f(c - hw*0.8)} {f(l*0.955)} Q {f(c)} {f(l*0.945)} {f(c + hw*0.8)} {f(l*0.955)}" fill="none" stroke="#000" stroke-opacity=".45" stroke-width="1.2"/>')
    elif sp == 'roof':
        A(f'<path d="M {f(c - hw*wr*0.95)} {f(l*rf1 - 1)} L {f(c + hw*wr*0.95)} {f(l*rf1 - 1)} L {f(c + hw*wr*0.85)} {f(l*rf1 + 2.2)} L {f(c - hw*wr*0.85)} {f(l*rf1 + 2.2)} Z" fill="#151619"/>')
    if spec.get('wiper'):
        A(f'<line x1="{f(c - hw*0.1)}" y1="{f(l*rg1 - 1)}" x2="{f(c + hw*0.32)}" y2="{f(l*rg1 - 4)}" stroke="#0a0a0a" stroke-width="1"/>')

    # ---------- stripes (player) ----------
    for (xoff, sw, col, op) in spec.get('stripes', []):
        A(f'<g clip-path="url(#{uid}bodyc)"><rect x="{f(c + xoff - sw/2)}" y="-2" width="{f(sw)}" height="{f(l + 4)}" fill="{col}" opacity="{op}"/></g>')

    # ---------- final rim light ----------
    A(f'<path d="{body}" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width=".7"/>')

    vb = f'{-SIDE_PAD} {-VERT_PAD} {f(w + 2*SIDE_PAD)} {f(l + 2*VERT_PAD)}'
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" width="{f((w + 2*SIDE_PAD)*5)}" height="{f((l + 2*VERT_PAD)*5)}">\n'
           f'{defs(uid)}\n<clipPath id="{uid}bodyc"><path d="{body}"/></clipPath>\n' + '\n'.join(out) + '\n</svg>\n')
    # stripes must sit under the glass: move them right after the body shading
    if spec.get('stripes'):
        parts = svg.split('\n')
        stripe_lines = [p for p in parts if 'bodyc)"><rect' in p]
        parts = [p for p in parts if p not in stripe_lines]
        idx = next(i for i, p in enumerate(parts) if f'url(#{uid}sy)' in p) + 1
        parts[idx:idx] = stripe_lines
        svg = '\n'.join(parts)
    open(f'{OUT}/vehicles/{name}.svg', 'w').write(svg)


# ======================= the cars =======================
# Body sizes (units) match js/config.js: player 87×228, coupe 85×226,
# sedan 81×232, hatch 78×200, suv 88×240, van 90×262, truck 105×400.

SPORT_PROFILE = [(0.0, 0.36), (0.008, 0.62), (0.03, 0.82), (0.07, 0.93), (0.13, 0.985), (0.2, 1.0), (0.28, 0.965),
                 (0.4, 0.9), (0.54, 0.92), (0.66, 0.99), (0.76, 1.0), (0.86, 0.975), (0.93, 0.93), (0.975, 0.84), (0.995, 0.66), (1.0, 0.4)]

vehicle('player', 87, 228, dict(
    profile=SPORT_PROFILE, axles=(0.2, 0.77), tyreW=10, tyreOut=2.2,
    cabin=(0.37, 0.48, 0.63, 0.75), cabinW=(0.72, 0.54, 0.5), cPillar=4,
    glassRoof=True, roofFill='#141518', sideIntake=True, spoiler='wing', bow=1.5,
    tailTop='bar', tailFace='bar', exhausts=(-0.5, -0.36, 0.36, 0.5), diffuser=True, headY=0.07,
    stripes=[(-6.2, 7.5, '#121316', 0.92), (6.2, 7.5, '#121316', 0.92), (-10.6, 0.9, '#c6ff00', 0.9), (10.6, 0.9, '#c6ff00', 0.9)],
    band=10, faceW=(0.86, 0.8), doorSeams=(0.0, 0.9), handles=(0.62,), mirrorBase=0.8,
))

COUPE_PROFILE = [(0.0, 0.42), (0.01, 0.66), (0.035, 0.84), (0.08, 0.92), (0.16, 0.95), (0.26, 0.93), (0.42, 0.9),
                 (0.58, 0.95), (0.7, 1.0), (0.8, 1.0), (0.9, 0.97), (0.96, 0.9), (0.99, 0.74), (1.0, 0.48)]
vehicle('coupe', 85, 226, dict(
    profile=COUPE_PROFILE, axles=(0.19, 0.76), tyreW=9.5, tyreOut=1.8, bow=1.4,
    cabin=(0.38, 0.49, 0.62, 0.76), cabinW=(0.7, 0.56, 0.46), cPillar=6,
    spoiler='lip', tailTop='bar', tailFace='bar', exhausts=(-0.42, 0.42), diffuser=True, grille='wide',
    band=9, doorSeams=(0.0, 0.92), handles=(0.65,), sideIntake=True,
))

vehicle('sedan', 81, 232, dict(
    profile=[(0.0, 0.5), (0.01, 0.7), (0.035, 0.87), (0.08, 0.96), (0.16, 0.99), (0.26, 0.98), (0.45, 0.965), (0.65, 0.975),
             (0.79, 0.99), (0.9, 0.97), (0.96, 0.92), (0.99, 0.78), (1.0, 0.5)],
    axles=(0.18, 0.79), cabin=(0.3, 0.4, 0.63, 0.74), cabinW=(0.78, 0.64, 0.66), cPillar=3.5, bow=1.1,
    fin=True, tailTop='L', tailFace='split', exhausts=(-0.55,), spoiler='lip', chrome=True, grille='wide',
    doorSeams=(0.0, 0.48, 1.0), handles=(0.32, 0.82),
))

vehicle('hatch', 78, 200, dict(
    profile=[(0.0, 0.56), (0.012, 0.74), (0.04, 0.89), (0.09, 0.97), (0.2, 0.995), (0.5, 0.975), (0.78, 0.995), (0.91, 0.975),
             (0.965, 0.92), (0.992, 0.8), (1.0, 0.6)],
    axles=(0.17, 0.8), cabin=(0.27, 0.38, 0.75, 0.86), cabinW=(0.8, 0.68, 0.74), cPillar=5,
    spoiler='roof', wiper=True, tailTop='vert', tailFace='split', exhausts=(-0.5,), band=8,
    doorSeams=(0.0, 0.5, 1.0), handles=(0.3, 0.78), bPillar=0.45,
))

vehicle('suv', 88, 240, dict(
    profile=[(0.0, 0.66), (0.008, 0.8), (0.025, 0.92), (0.06, 0.985), (0.2, 1.0), (0.5, 0.99), (0.8, 1.0), (0.94, 0.99),
             (0.985, 0.93), (0.999, 0.78), (1.0, 0.68)],
    axles=(0.18, 0.8), tyreW=11, tyreOut=1.8, cabin=(0.24, 0.33, 0.82, 0.88), cabinW=(0.8, 0.72, 0.78), cPillar=4,
    rails=True, sunroof=True, fin=True, wiper=True, tailTop='vert', tailFace='split', exhausts=(-0.5,), band=11, cladding=True, grille='tall',
    doorSeams=(0.0, 0.42, 0.95), handles=(0.25, 0.7), bonnetLines=True,
))

vehicle('van', 90, 262, dict(
    profile=[(0.0, 0.7), (0.01, 0.86), (0.03, 0.96), (0.08, 1.0), (0.5, 1.0), (0.96, 1.0), (0.99, 0.96), (1.0, 0.86)],
    axles=(0.15, 0.82), tyreW=11, cabin=(0.12, 0.2, 0.96, 0.975), cabinW=(0.86, 0.86, 0.86), cPillar=2,
    tailTop='vert', tailFace='split', exhausts=(-0.55,), band=12, faceW=(0.94, 0.9), bonnetLines=False,
    doorSeams=(0.0, 0.25, 0.62), handles=(0.12, 0.55), wiper=False,
))


# Box truck: cab + cargo body, same lighting and finish as the cars.
def truck():
    name, w, l = 'truck', 105, 400
    uid = 'tr'
    c, hw = w / 2, w / 2
    out = []
    A = out.append
    cab_l = 100
    # wheels
    for ay, tw in ((0.12, 12), (0.78, 12), (0.88, 12)):
        for sx in (-1, 1):
            x = c + sx * (hw - tw / 2 + 1.4)
            A(f'<rect x="{f(x - tw/2)}" y="{f(l*ay - 15)}" width="{tw}" height="30" rx="4" fill="url(#{uid}tyre)"/>')
    # cab
    cab = smooth_closed(mirror_outline(w - 8, cab_l + 14, [(0.0, 0.8), (0.03, 0.93), (0.1, 0.99), (0.5, 1.0), (1.0, 1.0)]), 1.0)
    A(f'<g transform="translate(4 0)"><path d="{cab}" fill="#000" opacity=".5" filter="url(#{uid}b2)"/>'
      f'<path d="{cab}" fill="{{{{BODY}}}}"/><path d="{cab}" fill="url(#{uid}sx)"/><path d="{cab}" fill="url(#{uid}sy)"/>'
      f'<rect x="{f((w-8)*0.12)}" y="10" width="{f((w-8)*0.76)}" height="16" rx="3" fill="url(#{uid}glass)"/>'
      f'<path d="M {f((w-8)*0.18)} 23 L {f((w-8)*0.4)} 12 L {f((w-8)*0.48)} 12 L {f((w-8)*0.26)} 23 Z" fill="#cfe3f2" opacity=".16"/>'
      f'<rect x="{f((w-8)*0.16)}" y="30" width="{f((w-8)*0.68)}" height="58" rx="5" fill="#000" fill-opacity=".08"/>'
      f'<ellipse cx="{f((w-8)*0.36)}" cy="58" rx="16" ry="24" fill="url(#{uid}spec)" opacity=".35"/>'
      f'</g>')
    for sx in (-1, 1):
        A(f'<rect x="{f(c + sx*(hw + 1.5) - 2.5)}" y="22" width="5" height="9" rx="1.5" fill="#1a1c1f"/>')
        A(f'<rect x="{f(c + sx*hw*0.62 - 6)}" y="2" width="12" height="3" rx="1.4" fill="#eef4ff"/>')
    # cargo box
    by = cab_l - 4
    A(f'<rect x="0" y="{by}" width="{w}" height="{l - by}" rx="3" fill="#000" opacity=".5" filter="url(#{uid}b2)" transform="translate(0 1.5)"/>')
    A(f'<rect x="0" y="{by}" width="{w}" height="{l - by}" rx="3" fill="#e1e4e7"/>')
    A(f'<rect x="0" y="{by}" width="{w}" height="{l - by}" rx="3" fill="url(#{uid}sx)"/>')
    for i in range(1, 12):
        y = by + i * (l - by) / 12
        A(f'<line x1="3" y1="{f(y)}" x2="{w - 3}" y2="{f(y)}" stroke="#000" stroke-opacity=".09" stroke-width="1.2"/>')
        A(f'<line x1="3" y1="{f(y + 1.2)}" x2="{w - 3}" y2="{f(y + 1.2)}" stroke="#fff" stroke-opacity=".25" stroke-width=".6"/>')
    A(f'<ellipse cx="{f(c - 22)}" cy="{f(by + (l - by)*0.4)}" rx="24" ry="{f((l - by)*0.35)}" fill="url(#{uid}spec)" opacity=".3"/>')
    A(f'<rect x="0" y="{by}" width="{w}" height="{l - by}" rx="3" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="1"/>')
    # rear face of the box (doors) — seen from behind; drawn last so nothing shades the lights
    fy0, fy1 = l - 3, l + 12
    A(f'<rect x="{f(2)}" y="{f(fy0)}" width="{f(w - 4)}" height="{f(fy1 - fy0)}" rx="2" fill="#c9cdd1"/>')
    A(f'<rect x="{f(2)}" y="{f(fy0)}" width="{f(w - 4)}" height="{f(fy1 - fy0)}" rx="2" fill="url(#{uid}face)"/>')
    A(f'<line x1="{f(c)}" y1="{f(fy0)}" x2="{f(c)}" y2="{f(fy1 - 3)}" stroke="#000" stroke-opacity=".35" stroke-width=".8"/>')
    for sx in (-1, 1):
        A(f'<rect x="{f(c + sx*hw*0.82 - 3)}" y="{f(fy0 + 2)}" width="6" height="3.4" rx="1" fill="url(#{uid}tail)"/>')
        for k in (0.3, 0.6):
            A(f'<line x1="{f(c + sx*hw*k)}" y1="{f(fy0 + 1)}" x2="{f(c + sx*hw*k)}" y2="{f(fy1 - 3)}" stroke="#7c8186" stroke-width=".9"/>')
    A(f'<rect x="{f(4)}" y="{f(fy1 - 3)}" width="{f(w - 8)}" height="3" rx="1" fill="#111214"/>')
    vb = f'{-SIDE_PAD} {-VERT_PAD} {f(w + 2*SIDE_PAD)} {f(l + 2*VERT_PAD)}'
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" width="{f((w + 2*SIDE_PAD)*4)}" height="{f((l + 2*VERT_PAD)*4)}">\n'
           f'{defs(uid)}\n' + '\n'.join(out) + '\n</svg>\n')
    open(f'{OUT}/vehicles/{name}.svg', 'w').write(svg)


truck()
print('vehicles written:', sorted(os.listdir(f'{OUT}/vehicles')))
