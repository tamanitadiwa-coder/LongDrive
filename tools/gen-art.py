"""Generates LongDrive's original SVG art (vehicles + scenery).

Vehicles are top-down, front pointing UP. Body colour is the token
{{BODY}} so the game can recolour one file into many paint colours.
All art is original geometry — no traced or copied designs.
"""
import os, math, random, sys

OUT = sys.argv[1]
os.makedirs(f'{OUT}/vehicles', exist_ok=True)
os.makedirs(f'{OUT}/scenery', exist_ok=True)

def f(v):
    return f'{v:.2f}'.rstrip('0').rstrip('.')

def body_path(w, l, nose=0.075, tail=0.06, bulge=1.2, waist=0.0):
    """Closed outline, symmetric about x = w/2. Front at y=0."""
    c = w / 2
    fr = l * nose       # front corner length
    rr = l * tail       # rear corner length
    a1, a2 = l * 0.14, l * 0.30   # front wheel arch span
    b1, b2 = l * 0.68, l * 0.86   # rear wheel arch span
    def side(sx):
        # sx = +1 right side, -1 left side; returns list of path pieces from front-centre to rear-centre
        X = lambda dx: c + sx * dx
        hw = w / 2
        p = []
        p.append(f'C {f(X(hw*0.62))} {f(0)} {f(X(hw-1.2))} {f(fr*0.25)} {f(X(hw-1.4))} {f(fr)}')
        p.append(f'L {f(X(hw-1.0))} {f(a1)}')
        p.append(f'Q {f(X(hw+bulge))} {f((a1+a2)/2)} {f(X(hw-0.6-waist))} {f(a2)}')
        p.append(f'L {f(X(hw-1.0-waist))} {f(b1)}')
        p.append(f'Q {f(X(hw+bulge))} {f((b1+b2)/2)} {f(X(hw-1.0))} {f(b2)}')
        p.append(f'L {f(X(hw-1.4))} {f(l-rr)}')
        p.append(f'C {f(X(hw-1.2))} {f(l-rr*0.2)} {f(X(hw*0.62))} {f(l)} {f(c)} {f(l)}')
        return p
    right = side(+1)
    # left side drawn rear->front: rebuild by reversing geometry
    left = []
    hw = w / 2
    X = lambda dx: c - dx
    left.append(f'C {f(X(hw*0.62))} {f(l)} {f(X(hw-1.2))} {f(l-rr*0.2)} {f(X(hw-1.4))} {f(l-rr)}')
    left.append(f'L {f(X(hw-1.0))} {f(b2)}')
    left.append(f'Q {f(X(hw+bulge))} {f((b1+b2)/2)} {f(X(hw-1.0-waist))} {f(b1)}')
    left.append(f'L {f(X(hw-0.6-waist))} {f(a2)}')
    left.append(f'Q {f(X(hw+bulge))} {f((a1+a2)/2)} {f(X(hw-1.0))} {f(a1)}')
    left.append(f'L {f(X(hw-1.4))} {f(fr)}')
    left.append(f'C {f(X(hw-1.2))} {f(fr*0.25)} {f(X(hw*0.62))} {f(0)} {f(c)} {f(0)}')
    return f'M {f(c)} 0 ' + ' '.join(right) + ' ' + ' '.join(left) + ' Z'

def trap(cx, y1, y2, w1, w2, r=2.5):
    """Trapezoid (top width w1 at y1, bottom width w2 at y2) with softened corners."""
    return (f'M {f(cx-w1/2+r)} {f(y1)} L {f(cx+w1/2-r)} {f(y1)} Q {f(cx+w1/2)} {f(y1)} {f(cx+w1/2)} {f(y1+r)} '
            f'L {f(cx+w2/2)} {f(y2-r)} Q {f(cx+w2/2)} {f(y2)} {f(cx+w2/2-r)} {f(y2)} '
            f'L {f(cx-w2/2+r)} {f(y2)} Q {f(cx-w2/2)} {f(y2)} {f(cx-w2/2)} {f(y2-r)} '
            f'L {f(cx-w1/2)} {f(y1+r)} Q {f(cx-w1/2)} {f(y1)} {f(cx-w1/2+r)} {f(y1)} Z')

DEFS = '''<defs>
  <linearGradient id="shadeX" x1="0" x2="1" y1="0" y2="0">
    <stop offset="0" stop-color="#000" stop-opacity=".55"/>
    <stop offset=".16" stop-color="#000" stop-opacity=".12"/>
    <stop offset=".38" stop-color="#fff" stop-opacity=".16"/>
    <stop offset=".55" stop-color="#fff" stop-opacity=".05"/>
    <stop offset=".84" stop-color="#000" stop-opacity=".14"/>
    <stop offset="1" stop-color="#000" stop-opacity=".6"/>
  </linearGradient>
  <linearGradient id="shadeY" x1="0" x2="0" y1="0" y2="1">
    <stop offset="0" stop-color="#fff" stop-opacity=".10"/>
    <stop offset=".5" stop-color="#fff" stop-opacity="0"/>
    <stop offset="1" stop-color="#000" stop-opacity=".22"/>
  </linearGradient>
  <linearGradient id="glass" x1="0" x2="1" y1="0" y2="1">
    <stop offset="0" stop-color="#2a3138"/>
    <stop offset=".45" stop-color="#0c0f12"/>
    <stop offset="1" stop-color="#05070a"/>
  </linearGradient>
  <linearGradient id="glassRear" x1="0" x2="1" y1="1" y2="0">
    <stop offset="0" stop-color="#1d2329"/>
    <stop offset=".6" stop-color="#090b0e"/>
    <stop offset="1" stop-color="#05070a"/>
  </linearGradient>
  <linearGradient id="roofShade" x1="0" x2="1">
    <stop offset="0" stop-color="#000" stop-opacity=".30"/>
    <stop offset=".4" stop-color="#fff" stop-opacity=".10"/>
    <stop offset="1" stop-color="#000" stop-opacity=".32"/>
  </linearGradient>
</defs>'''

def svg(w, l, inner):
    pad = 4
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{-pad} {-pad} {f(w+2*pad)} {f(l+2*pad)}" '
            f'width="{f((w+2*pad)*4)}" height="{f((l+2*pad)*4)}">\n{DEFS}\n{inner}\n</svg>\n')

def car(name, w, l, *, ws=(0.25, 0.39), roof=(0.39, 0.66), rw=(0.66, 0.77), nose=0.075, tail=0.06,
        ws_w=(0.70, 0.86), rw_w=(0.84, 0.70), roof_w=0.80, bulge=1.2, extras='', stripe=None, roof_fill='{{BODY}}'):
    c = w / 2
    body = body_path(w, l, nose, tail, bulge)
    parts = [f'<path d="{body}" fill="{{{{BODY}}}}"/>',
             f'<path d="{body}" fill="url(#shadeX)"/>',
             f'<path d="{body}" fill="url(#shadeY)"/>']
    if stripe:
        sw, col = stripe
        parts.append(f'<rect x="{f(c-sw/2)}" y="{f(l*0.012)}" width="{f(sw)}" height="{f(l*0.976)}" fill="{col}"/>')
    # hood crease lines
    parts.append(f'<path d="M {f(c-w*0.2)} {f(l*0.05)} Q {f(c-w*0.24)} {f(l*0.15)} {f(c-w*0.27)} {f(ws[0]*l)}" '
                 f'stroke="#000" stroke-opacity=".18" stroke-width=".9" fill="none"/>')
    parts.append(f'<path d="M {f(c+w*0.2)} {f(l*0.05)} Q {f(c+w*0.24)} {f(l*0.15)} {f(c+w*0.27)} {f(ws[0]*l)}" '
                 f'stroke="#fff" stroke-opacity=".14" stroke-width=".9" fill="none"/>')
    # side windows (thin dark strips along cabin)
    sy1, sy2 = ws[0] * l + 3, rw[1] * l - 3
    parts.append(f'<path d="{trap(c, sy1, sy2, w*ws_w[1]+3, w*rw_w[0]+3, 4)}" fill="#07090b"/>')
    # windscreen, roof, rear window
    parts.append(f'<path d="{trap(c, ws[0]*l, ws[1]*l, w*ws_w[0], w*ws_w[1], 3)}" fill="url(#glass)"/>')
    parts.append(f'<path d="{trap(c, roof[0]*l, roof[1]*l, w*roof_w, w*roof_w, 4)}" fill="{roof_fill}"/>')
    parts.append(f'<path d="{trap(c, roof[0]*l, roof[1]*l, w*roof_w, w*roof_w, 4)}" fill="url(#roofShade)"/>')
    parts.append(f'<path d="{trap(c, rw[0]*l, rw[1]*l, w*rw_w[0], w*rw_w[1], 3)}" fill="url(#glassRear)"/>')
    # glass glint
    parts.append(f'<path d="M {f(c-w*0.22)} {f(ws[0]*l+2)} L {f(c-w*0.05)} {f(ws[0]*l+2)} L {f(c-w*0.2)} {f(ws[1]*l-2)} L {f(c-w*0.32)} {f(ws[1]*l-2)} Z" fill="#fff" fill-opacity=".07"/>')
    # mirrors
    my = ws[0] * l + 2
    for sx in (-1, 1):
        mx = c + sx * (w / 2 + 1.2)
        parts.append(f'<ellipse cx="{f(mx)}" cy="{f(my)}" rx="3.4" ry="2.2" fill="{{{{BODY}}}}"/>')
        parts.append(f'<ellipse cx="{f(mx)}" cy="{f(my)}" rx="3.4" ry="2.2" fill="#000" fill-opacity=".25"/>')
    # headlights (front corners)
    for sx in (-1, 1):
        x0 = c + sx * w * 0.30
        parts.append(f'<path d="M {f(x0 - sx*7)} {f(l*0.018+1.2)} Q {f(x0+sx*6)} {f(l*0.012)} {f(x0+sx*11)} {f(l*0.04)} '
                     f'L {f(x0+sx*9)} {f(l*0.052)} Q {f(x0)} {f(l*0.036)} {f(x0 - sx*7)} {f(l*0.03)} Z" fill="#eef3f6" fill-opacity=".92"/>')
    # tail lights (rear corners) — visible from the chase camera
    for sx in (-1, 1):
        x0 = c + sx * w * 0.31
        parts.append(f'<path d="M {f(x0 - sx*8)} {f(l-l*0.02-1.5)} L {f(x0+sx*10)} {f(l-l*0.032)} '
                     f'Q {f(x0+sx*12.5)} {f(l-l*0.022)} {f(x0+sx*10)} {f(l-l*0.012)} L {f(x0 - sx*8)} {f(l-l*0.008)} Z" fill="#d0141e"/>')
        parts.append(f'<path d="M {f(x0 - sx*6)} {f(l-l*0.022)} L {f(x0+sx*8)} {f(l-l*0.027)}" stroke="#ff6a5c" stroke-width="1.1" stroke-linecap="round"/>')
    # rim light
    parts.append(f'<path d="{body}" fill="none" stroke="#fff" stroke-opacity=".16" stroke-width=".8"/>')
    parts.append(extras)
    open(f'{OUT}/vehicles/{name}.svg', 'w').write(svg(w, l, '\n'.join(parts)))

# Units: 1 unit = 2 cm. width 100 = 2.0 m.
car('hatch', 88, 200, ws=(0.24, 0.40), roof=(0.40, 0.72), rw=(0.72, 0.82), tail=0.05, nose=0.08)
car('sedan', 92, 232, ws=(0.27, 0.40), roof=(0.40, 0.64), rw=(0.64, 0.76))
car('coupe', 96, 226, ws=(0.31, 0.45), roof=(0.45, 0.64), rw=(0.64, 0.75), bulge=2.2, roof_w=0.74, ws_w=(0.64, 0.82), rw_w=(0.78, 0.62))
car('suv', 98, 240, ws=(0.22, 0.33), roof=(0.33, 0.76), rw=(0.76, 0.84), tail=0.04, nose=0.06, roof_w=0.84,
    extras='<rect x="13" y="82" width="2.4" height="96" rx="1.2" fill="#111" fill-opacity=".55"/><rect x="82.6" y="82" width="2.4" height="96" rx="1.2" fill="#111" fill-opacity=".55"/>')
car('van', 100, 262, ws=(0.12, 0.22), roof=(0.22, 0.97), rw=(0.97, 0.975), tail=0.025, nose=0.05, roof_w=0.90, ws_w=(0.74, 0.90), rw_w=(0.9, 0.9), bulge=0.6,
    extras='<g stroke="#000" stroke-opacity=".16" stroke-width=".8"><line x1="10" y1="110" x2="90" y2="110"/><line x1="10" y1="170" x2="90" y2="170"/><line x1="10" y1="225" x2="90" y2="225"/></g>')
# Player: wide sports car, graphite roof + glass, thin lime spine stripe (LongDrive accent).
car('player', 98, 228, ws=(0.33, 0.47), roof=(0.47, 0.63), rw=(0.63, 0.73), bulge=2.6, roof_w=0.70, ws_w=(0.62, 0.80), rw_w=(0.74, 0.58),
    nose=0.09, tail=0.07, stripe=(3.2, '#c6ff00'), roof_fill='#1b1e22')

# Box truck: cab in {{BODY}} at the front, cargo box neutral.
def truck():
    w, l = 116, 400
    c = w / 2
    cab_l = 98
    cab = body_path(w - 6, cab_l + 30, 0.10, 0.02, 0.6)
    parts = [f'<g transform="translate(3,0)"><path d="{cab}" fill="{{{{BODY}}}}"/><path d="{cab}" fill="url(#shadeX)"/>'
             f'<path d="{trap((w-6)/2, 14, 34, (w-6)*0.78, (w-6)*0.86, 3)}" fill="url(#glass)"/></g>']
    box_y = cab_l - 6
    parts.append(f'<rect x="0" y="{box_y}" width="{w}" height="{l-box_y}" rx="3" fill="#d9dcdf"/>')
    parts.append(f'<rect x="0" y="{box_y}" width="{w}" height="{l-box_y}" rx="3" fill="url(#shadeX)"/>')
    for i in range(1, 9):
        y = box_y + i * (l - box_y) / 9
        parts.append(f'<line x1="3" y1="{f(y)}" x2="{w-3}" y2="{f(y)}" stroke="#000" stroke-opacity=".10" stroke-width="1"/>')
    parts.append(f'<rect x="0" y="{box_y}" width="{w}" height="{l-box_y}" rx="3" fill="none" stroke="#fff" stroke-opacity=".25" stroke-width="1"/>')
    for sx in (-1, 1):
        x0 = c + sx * (w / 2 - 9)
        parts.append(f'<rect x="{f(x0-6)}" y="{l-5}" width="12" height="4" rx="1.5" fill="#d0141e"/>')
    open(f'{OUT}/vehicles/truck.svg', 'w').write(svg(w, l, '\n'.join(parts)))
truck()

# ---------------- Scenery (top-down) ----------------
def palm(name, seed, fronds=9, r=60):
    rnd = random.Random(seed)
    parts = ['<defs><linearGradient id="frond" x1="0" x2="1"><stop offset="0" stop-color="#1c3318"/>'
             '<stop offset=".55" stop-color="#3f6a2c"/><stop offset="1" stop-color="#5d8a3a"/></linearGradient></defs>']
    c = r + 6
    for i in range(fronds):
        a = (i / fronds) * math.tau + rnd.uniform(-0.18, 0.18)
        L = r * rnd.uniform(0.78, 1.0)
        bend = rnd.uniform(-0.25, 0.25)
        tip = (c + math.cos(a) * L, c + math.sin(a) * L)
        mid = (c + math.cos(a + bend) * L * 0.55, c + math.sin(a + bend) * L * 0.55)
        wdt = L * 0.23
        n = (-math.sin(a), math.cos(a))
        p1 = (mid[0] + n[0] * wdt, mid[1] + n[1] * wdt)
        p2 = (mid[0] - n[0] * wdt, mid[1] - n[1] * wdt)
        parts.append(f'<g transform="rotate(0)"><path d="M {f(c)} {f(c)} Q {f(p1[0])} {f(p1[1])} {f(tip[0])} {f(tip[1])} '
                     f'Q {f(p2[0])} {f(p2[1])} {f(c)} {f(c)} Z" fill="url(#frond)" '
                     f'transform="rotate({f(math.degrees(0))} {f(c)} {f(c)})"/>'
                     f'<path d="M {f(c)} {f(c)} Q {f(mid[0])} {f(mid[1])} {f(tip[0])} {f(tip[1])}" stroke="#9bbb6a" stroke-opacity=".35" stroke-width="1.2" fill="none"/></g>')
    parts.append(f'<circle cx="{f(c)}" cy="{f(c)}" r="{f(r*0.1)}" fill="#4a3b24"/>')
    s = 2 * c
    open(f'{OUT}/scenery/{name}.svg', 'w').write(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {f(s)} {f(s)}" width="{f(s*3)}" height="{f(s*3)}">' + ''.join(parts) + '</svg>\n')

def blob_path(cx, cy, r, rnd, n=9, jitter=0.28):
    pts = []
    for i in range(n):
        a = i / n * math.tau
        rr = r * (1 + rnd.uniform(-jitter, jitter))
        pts.append((cx + math.cos(a) * rr, cy + math.sin(a) * rr * 0.86))
    d = f'M {f((pts[0][0]+pts[-1][0])/2)} {f((pts[0][1]+pts[-1][1])/2)} '
    for i in range(n):
        p, q = pts[i], pts[(i + 1) % n]
        d += f'Q {f(p[0])} {f(p[1])} {f((p[0]+q[0])/2)} {f((p[1]+q[1])/2)} '
    return d + 'Z'

def rock(name, seed):
    rnd = random.Random(seed)
    s = 120
    parts = ['<defs><linearGradient id="rk" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a39d94"/>'
             '<stop offset=".5" stop-color="#77716a"/><stop offset="1" stop-color="#46423d"/></linearGradient></defs>']
    for k in range(rnd.randint(2, 4)):
        cx, cy, r = rnd.uniform(38, 82), rnd.uniform(38, 82), rnd.uniform(18, 34)
        d = blob_path(cx, cy, r, rnd, n=rnd.randint(6, 9), jitter=0.22)
        parts.append(f'<path d="{d}" fill="url(#rk)"/>')
        parts.append(f'<path d="{blob_path(cx - r*0.18, cy - r*0.2, r*0.5, rnd, 6, 0.2)}" fill="#d8d2c8" fill-opacity=".18"/>')
        parts.append(f'<path d="{d}" fill="none" stroke="#2b2825" stroke-opacity=".45" stroke-width="1.2"/>')
    open(f'{OUT}/scenery/{name}.svg', 'w').write(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {s} {s}" width="{s*3}" height="{s*3}">' + ''.join(parts) + '</svg>\n')

def bush(name, seed, dark='#1e3a1f', mid='#2f5a2b', light='#4f7d3a'):
    rnd = random.Random(seed)
    s = 120
    parts = []
    for k in range(rnd.randint(5, 8)):
        cx, cy, r = rnd.uniform(30, 90), rnd.uniform(30, 90), rnd.uniform(14, 26)
        parts.append(f'<circle cx="{f(cx)}" cy="{f(cy)}" r="{f(r)}" fill="{dark}"/>')
    for k in range(rnd.randint(5, 8)):
        cx, cy, r = rnd.uniform(32, 84), rnd.uniform(30, 82), rnd.uniform(9, 19)
        parts.append(f'<circle cx="{f(cx)}" cy="{f(cy)}" r="{f(r)}" fill="{mid}"/>')
    for k in range(rnd.randint(4, 7)):
        cx, cy, r = rnd.uniform(34, 76), rnd.uniform(30, 70), rnd.uniform(4, 9)
        parts.append(f'<circle cx="{f(cx)}" cy="{f(cy)}" r="{f(r)}" fill="{light}" fill-opacity=".8"/>')
    open(f'{OUT}/scenery/{name}.svg', 'w').write(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {s} {s}" width="{s*3}" height="{s*3}">' + ''.join(parts) + '</svg>\n')

palm('palm-a', 3, 12, 60)
palm('palm-b', 11, 11, 56)
rock('rock-a', 5)
rock('rock-b', 9)
bush('bush-a', 4)
bush('tree-a', 12, '#16301a', '#244a26', '#3d6a34')
print('ok', sorted(os.listdir(f'{OUT}/vehicles')), sorted(os.listdir(f'{OUT}/scenery')))
