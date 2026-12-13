#!/usr/bin/env python3
"""LongDrive — vehicle renderer (Stage 2.2).

Builds each vehicle as a real 3D model (lofted body, cabin, glass, mirrors,
bumpers, lights, tyres) and renders it with a small software rasteriser
from the game's own camera angle, so the sprites show roof, rear and depth
instead of a flat plan view.

Output (assets/vehicles/):
  <type>.webp       atlas of three equal panels, left to right:
                      base  — lit colours; car paint is stored as grey light
                              intensity so the game can tint it any colour
                      spec  — clear-coat reflections + tail-light glow,
                              drawn over the tinted body
                      mask  — where the paint is (alpha)
  <type>-shadow.webp  soft ground shadow (sun + contact), low resolution
  vehicles.json     sizes and anchor points (ground centre of the car)

Only numpy + Pillow. Run:  python3 tools/render-vehicles.py
"""
import json, math, os, sys
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# The browser game's art goes to assets/ at the defaults below. The mobile
# app renders sharper copies into mobile/assets with, for example:
#   LONGDRIVE_ART_ROOT=mobile/assets LONGDRIVE_PPM=150 LONGDRIVE_TT_PPM=120 python3 tools/render-vehicles.py
ART_ROOT = os.path.abspath(os.environ.get('LONGDRIVE_ART_ROOT') or os.path.join(ROOT, 'assets'))
OUT = os.path.join(ART_ROOT, 'vehicles')

# ---------------------------------------------------------------- camera
# The game draws ground length at ky px/m and width at pxPerM px/m; on the
# reference phone screen ky/pxPerM = 0.757 = sin(elevation) → 49°.
ELEV = math.radians(49.0)
CA, SA = math.cos(ELEV), math.sin(ELEV)
D = np.array([CA, 0.0, -SA])          # view direction (camera → scene)
V = -D                                 # towards the camera
UP = np.array([SA, 0.0, CA])           # screen up
SUN = np.array([0.35, -0.45, 0.82]); SUN /= np.linalg.norm(SUN)
HALF = SUN + V; HALF /= np.linalg.norm(HALF)

def set_camera(elev_deg):
    """Change the camera elevation (the garage turntable uses a lower one)."""
    global ELEV, CA, SA, D, V, UP, HALF
    ELEV = math.radians(elev_deg)
    CA, SA = math.cos(ELEV), math.sin(ELEV)
    D = np.array([CA, 0.0, -SA]); V = -D; UP = np.array([SA, 0.0, CA])
    HALF = SUN + V; HALF /= np.linalg.norm(HALF)


PPM = int(os.environ.get('LONGDRIVE_PPM', 100))      # output pixels per metre
SS = 3         # supersampling
SH_PPM = 24    # shadow pixels per metre

# ---------------------------------------------------------------- materials
M_NONE, M_PAINT, M_GLASS, M_TRIM, M_CHROME, M_TAIL, M_HEAD, M_TYRE, M_RIM, M_PLATE, \
    M_STRIPE, M_LIME, M_GRILLE, M_LIGHTBAR, M_BOX, M_CARBON, M_EXHAUST, M_LOUVER = range(18)

P_BODY, P_TYRE, P_MIRROR, P_WING, P_RAIL, P_BOX, P_CHASSIS = range(1, 8)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def pchip(pts, s):
    """Monotone cubic interpolation through (s, value) control points."""
    xs = np.array([p[0] for p in pts], float)
    ys = np.array([p[1] for p in pts], float)
    s = np.asarray(s, float)
    h = np.diff(xs); dl = np.diff(ys) / h
    m = np.zeros_like(ys)
    for i in range(1, len(xs) - 1):
        if dl[i - 1] * dl[i] > 0:
            w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / dl[i - 1] + w2 / dl[i])
    m[0], m[-1] = dl[0], dl[-1]
    idx = np.clip(np.searchsorted(xs, s) - 1, 0, len(xs) - 2)
    x0, x1, y0, y1 = xs[idx], xs[idx + 1], ys[idx], ys[idx + 1]
    hh = x1 - x0; t = np.clip((s - x0) / hh, 0, 1)
    h00 = 2 * t**3 - 3 * t**2 + 1; h10 = t**3 - 2 * t**2 + t; h01 = -2 * t**3 + 3 * t**2; h11 = t**3 - t**2
    out = h00 * y0 + h10 * hh * m[idx] + h01 * y1 + h11 * hh * m[idx + 1]
    out = np.where(s < xs[0], ys[0], out)
    return np.where(s > xs[-1], ys[-1], out)


# ---------------------------------------------------------------- vehicle specs
# s runs 0 (rear bumper) → 1 (front bumper). Heights in metres.
# shoulder: deck / hood / beltline; roof: top of the cabin (only where above
# the shoulder). Widths/lengths match js/config.js exactly (collision sizes).
SPECS = {
    'player': dict(  # low sports coupe, the hero car
        W=1.74, L=4.56, zb=0.13, nr=7, nf=5, nose=0.10, hips=0.035, tuck=0.07,
        shoulder=[(0, .66), (.03, .74), (.12, .80), (.28, .82), (.48, .80), (.60, .74), (.80, .66), (.95, .60), (1, .50)],
        roof=[(.20, .80), (.34, 1.05), (.44, 1.17), (.52, 1.18), (.58, 1.13), (.72, .74)],
        cabin=0.70, belt_ledge=0.05, axles=(.19, .80), R=0.33, tw=0.27,
        gaps=[(.47, 'side'), (.82, 'top')], wing=True, stripes=True, lightbar=True, exhaust=4, plate=False),
    'coupe': dict(
        W=1.70, L=4.52, zb=0.14, nr=7, nf=5, nose=0.08, hips=0.03, tuck=0.06,
        shoulder=[(0, .70), (.03, .78), (.14, .84), (.28, .85), (.50, .84), (.62, .80), (.82, .72), (.96, .64), (1, .54)],
        roof=[(.18, .84), (.36, 1.15), (.46, 1.26), (.54, 1.26), (.60, 1.20), (.73, .80)],
        cabin=0.72, belt_ledge=0.05, axles=(.20, .81), R=0.32, tw=0.24,
        gaps=[(.48, 'side'), (.83, 'top'), (.16, 'top')], lightbar=True, exhaust=2, plate=True),
    'sedan': dict(
        W=1.62, L=4.64, zb=0.15, nr=8, nf=6, nose=0.07, hips=0.0, tuck=0.06,
        shoulder=[(0, .80), (.03, .88), (.10, .93), (.24, .95), (.50, .94), (.66, .91), (.84, .82), (.96, .74), (1, .62)],
        roof=[(.22, .95), (.36, 1.34), (.44, 1.42), (.56, 1.43), (.62, 1.38), (.74, .92)],
        cabin=0.78, belt_ledge=0.04, axles=(.20, .80), R=0.32, tw=0.22,
        gaps=[(.40, 'side'), (.57, 'side'), (.80, 'top'), (.16, 'top')], chrome=True, exhaust=1, plate=True, bpillar=.50),
    'hatch': dict(
        W=1.56, L=4.00, zb=0.15, nr=9, nf=6, nose=0.07, hips=0.0, tuck=0.05,
        shoulder=[(0, .86), (.03, .92), (.08, .95), (.30, .95), (.56, .93), (.70, .88), (.86, .80), (.96, .72), (1, .60)],
        roof=[(.02, .95), (.07, 1.34), (.16, 1.44), (.48, 1.46), (.58, 1.40), (.74, .90)],
        cabin=0.80, belt_ledge=0.04, axles=(.18, .80), R=0.31, tw=0.21,
        gaps=[(.47, 'side'), (.82, 'top')], exhaust=1, plate=True, bpillar=.45, hatchback=True),
    'suv': dict(
        W=1.76, L=4.80, zb=0.24, nr=9, nf=7, nose=0.06, hips=0.03, tuck=0.06,
        shoulder=[(0, 1.00), (.03, 1.06), (.08, 1.08), (.30, 1.09), (.60, 1.08), (.72, 1.04), (.86, .98), (.96, .92), (1, .80)],
        roof=[(.01, 1.08), (.05, 1.56), (.12, 1.68), (.50, 1.70), (.62, 1.64), (.76, 1.06)],
        cabin=0.84, belt_ledge=0.04, axles=(.18, .80), R=0.36, tw=0.25,
        gaps=[(.38, 'side'), (.58, 'side'), (.84, 'top')], cladding=True, rails=True, exhaust=1, plate=True, bpillar=.48,
        hatchback=True),
    # ---- Garage cars (Stage 2.5) — original designs, no brands or logos ----
    'veloce': dict(  # mid-engine supercar: long low nose, cab-forward, louvred engine cover
        W=1.78, L=4.58, zb=0.11, nr=6, nf=4, nose=0.14, hips=0.06, tuck=0.08,
        shoulder=[(0, .70), (.03, .80), (.10, .86), (.30, .86), (.44, .80), (.56, .70), (.76, .62), (.92, .56), (1, .44)],
        roof=[(.30, .86), (.40, 1.02), (.47, 1.12), (.55, 1.13), (.60, 1.08), (.71, .66)],
        cabin=0.66, belt_ledge=0.05, axles=(.20, .79), R=0.34, tw=0.30,
        gaps=[(.80, 'top')], lightbar=True, exhaust_pos=[0.12], louvers=(.11, .29), plate=False),
    'furia': dict(  # wedge supercar: sharp nose, flat tail, low wing
        W=1.80, L=4.52, zb=0.10, nr=10, nf=3, nose=0.18, hips=0.05, tuck=0.09,
        shoulder=[(0, .74), (.03, .82), (.10, .86), (.30, .86), (.46, .82), (.56, .70), (.80, .55), (.95, .46), (1, .38)],
        roof=[(.28, .86), (.38, 1.00), (.46, 1.08), (.52, 1.09), (.58, 1.02), (.72, .62)],
        cabin=0.62, belt_ledge=0.06, axles=(.20, .80), R=0.35, tw=0.32,
        gaps=[(.82, 'top')], lightbar=True, wing=True, exhaust_pos=[0.06], louvers=(.10, .27), plate=False),
    'atlas': dict(  # performance SUV: high body, big wheels, black cladding, quad exhaust
        W=1.78, L=4.70, zb=0.27, nr=8, nf=6, nose=0.07, hips=0.04, tuck=0.06,
        shoulder=[(0, 1.02), (.03, 1.08), (.08, 1.10), (.30, 1.11), (.60, 1.10), (.72, 1.06), (.86, 1.00), (.96, .94), (1, .82)],
        roof=[(.05, 1.10), (.13, 1.46), (.24, 1.64), (.47, 1.70), (.59, 1.63), (.73, 1.11)],
        cabin=0.80, belt_ledge=0.04, axles=(.18, .80), R=0.39, tw=0.29,
        gaps=[(.38, 'side'), (.58, 'side'), (.84, 'top')], lightbar=True, exhaust_pos=[0.30, 0.42], plate=True, bpillar=.48,
        hatchback=True, cladding=True),
    'kestrel': dict(  # rear-engine GT: rounded nose, wide hips, long fastback roof
        W=1.76, L=4.50, zb=0.12, nr=5, nf=4, nose=0.10, hips=0.07, tuck=0.07,
        shoulder=[(0, .66), (.04, .76), (.14, .82), (.30, .84), (.50, .80), (.62, .74), (.80, .70), (.94, .64), (1, .52)],
        roof=[(.06, .80), (.20, 1.00), (.36, 1.20), (.50, 1.24), (.58, 1.20), (.70, .76)],
        cabin=0.72, belt_ledge=0.05, axles=(.19, .80), R=0.33, tw=0.28,
        gaps=[(.47, 'side'), (.82, 'top')], lightbar=True, exhaust_pos=[0.10], plate=True, hatchback=True),
    'van': dict(
        W=1.80, L=5.24, zb=0.22, nr=11, nf=6, nose=0.06, hips=0.0, tuck=0.05,
        shoulder=[(0, 1.02), (.03, 1.06), (.50, 1.08), (.74, 1.06), (.86, 1.00), (.96, .92), (1, .80)],
        roof=[(.004, 1.06), (.02, 1.86), (.06, 1.95), (.62, 1.96), (.72, 1.86), (.85, 1.08)],
        cabin=0.90, belt_ledge=0.03, axles=(.17, .82), R=0.34, tw=0.23,
        gaps=[(.50, 'side'), (.70, 'side')], exhaust=1, plate=True, van=True, cladding=True),
    'truck': dict(
        W=2.10, L=8.00, zb=0.30, nr=12, nf=8, nose=0.04, hips=0.0, tuck=0.04,
        # cab only at the front (s > .74); the cargo box is a separate part
        shoulder=[(.70, 1.20), (.76, 1.30), (.90, 1.30), (.97, 1.22), (1, 1.05)],
        roof=[(.745, 1.30), (.76, 2.55), (.80, 2.70), (.90, 2.68), (.95, 2.40), (.985, 1.32)],
        cabin=0.86, belt_ledge=0.03, axles=(.14, .86), R=0.45, tw=0.30, truck=True, plate=True,
        gaps=[(.86, 'side')]),
}


# ---------------------------------------------------------------- mesh building
class Mesh:
    def __init__(self):
        self.P = []; self.N = []; self.part = []

    def add_grid(self, P, N, part):
        """P, N: (rows, cols, 3) grids → two triangles per cell."""
        r, c = P.shape[:2]
        a = P[:-1, :-1]; b = P[1:, :-1]; cc = P[1:, 1:]; d = P[:-1, 1:]
        na = N[:-1, :-1]; nb = N[1:, :-1]; nc = N[1:, 1:]; nd = N[:-1, 1:]
        for tri, ntri in (((a, b, cc), (na, nb, nc)), ((a, cc, d), (na, nc, nd))):
            self.P.append(np.stack(tri, axis=2).reshape(-1, 3, 3))
            self.N.append(np.stack(ntri, axis=2).reshape(-1, 3, 3))
            self.part.append(np.full((r - 1) * (c - 1), part))

    def done(self):
        return np.concatenate(self.P), np.concatenate(self.N), np.concatenate(self.part)


def grid_normals(P, centre_fn):
    du = np.gradient(P, axis=0); dv = np.gradient(P, axis=1)
    N = np.cross(du, dv)
    n = np.linalg.norm(N, axis=2, keepdims=True); N = N / np.maximum(n, 1e-9)
    out = P - centre_fn(P)
    flip = (N * out).sum(axis=2) < 0
    N[flip] *= -1
    # degenerate normals (collapsed ends): fall back to the outward vector
    bad = n[..., 0] < 1e-10
    if bad.any():
        o = out / np.maximum(np.linalg.norm(out, axis=2, keepdims=True), 1e-9)
        N[bad] = o[bad]
    return N


def body_profile(sp, s):
    W, L = sp['W'], sp['L']
    u_r = np.clip((0.5 - s) / 0.5, 0, 1); u_f = np.clip((s - 0.5) / 0.5, 0, 1)
    plan = np.where(s < 0.5, (1 - u_r ** sp['nr']) ** (1 / sp['nr']), (1 - u_f ** sp['nf']) ** (1 / sp['nf']))
    plan = plan * (1 - sp['nose'] * smoothstep(0.78, 1.0, s))
    hw = W / 2 * plan
    if sp['hips']:
        a = sp['axles'][0]
        hw = hw * (1 + sp['hips'] * np.exp(-((s - a) / 0.10) ** 2)) / (1 + sp['hips'])
    zs = pchip(sp['shoulder'], s)
    roof = pchip(sp['roof'], s)
    r0, r1 = sp['roof'][0][0], sp['roof'][-1][0]
    g = np.where((s > r0) & (s < r1), np.maximum(0, roof - zs), 0.0)
    zb = sp['zb'] + 0.04 * (1 - smoothstep(0.0, 0.07, s)) + 0.08 * smoothstep(0.92, 1.0, s)
    return hw, zs, g, zb


def build_body(sp, mesh, s_range=(0.0, 1.0), ns=150):
    L = sp['L']
    s = np.linspace(s_range[0], s_range[1], ns)
    hw, zs, g, zb = body_profile(sp, s)
    rows = []
    for i in range(ns):
        h = max(hw[i], 1e-4)
        k = min(1.0, h / 0.45)
        tuck = sp['tuck'] * k
        ins = 0.12 * k
        ledge = sp['belt_ledge'] * k
        z_sh = zs[i]; gi = g[i]; zbi = min(zb[i], z_sh - 0.2)
        wc = h * sp['cabin']
        pts = []
        # A: floor
        for t in np.linspace(0, 1, 4, endpoint=False): pts.append((t * (h - tuck - 0.06 * k), zbi))
        # B: lower round
        for t in np.linspace(0, 1, 5, endpoint=False):
            a = t * math.pi / 2
            pts.append((h - tuck - 0.06 * k + 0.06 * k * math.sin(a), zbi + 0.06 - 0.06 * math.cos(a)))
        # C: side, bulging outwards, max width ~60% up
        z0, z1 = zbi + 0.06, z_sh - 0.13
        for t in np.linspace(0, 1, 10, endpoint=False):
            z = z0 + (z1 - z0) * t
            bulge = math.sin(min(1, t / 0.62) * math.pi / 2) if t < 0.62 else 1 - 0.25 * ((t - 0.62) / 0.38) ** 2
            pts.append((h - tuck + tuck * bulge, z))
        # D: shoulder round over the top
        yS = h - 0.25 * tuck
        for t in np.linspace(0, 1, 9, endpoint=False):
            a = t * math.pi / 2
            pts.append((yS - ins + ins * math.cos(a), z_sh - 0.13 + 0.13 * math.sin(a)))
        y_e = yS - ins
        # E-H: cabin (collapses onto the deck where g = 0)
        gw0 = max(wc + 0.0, y_e - ledge)
        pts.append((y_e, z_sh))
        crown = 0.035
        for t in np.linspace(0, 1, 9, endpoint=False):  # F: glass side (tumblehome)
            y = gw0 + (wc - gw0) * (t ** 0.9)
            pts.append((y - 0.02 * math.sin(t * math.pi) * k, z_sh + (gi - 0.09 * min(1, gi / 0.3)) * t))
        rr = 0.12 * k
        zt = z_sh + gi
        for t in np.linspace(0, 1, 7, endpoint=False):  # G: roof edge round
            a = t * math.pi / 2
            pts.append((wc - rr + rr * math.cos(a), zt - 0.09 * min(1, gi / 0.3) * (1 - math.sin(a))))
        for t in np.linspace(0, 1, 8):  # H: roof / deck to the centre line
            y = (wc - rr) * (1 - t)
            pts.append((y, zt + crown * (1 - (y / max(wc, 1e-3)) ** 2) * (1 if gi > 0.05 else 0.6)))
        pts = np.array(pts)
        # Fenders: over each axle the outer body rises enough to cover the tyre
        # (low supercars), blending flat towards the centre of the bonnet/deck.
        fb = 0.0
        for a in sp['axles']:
            need = 2 * sp['R'] + 0.07 - float(pchip(sp['shoulder'], a))
            if need > 0: fb += need * math.exp(-((s[i] - a) / 0.075) ** 2)
        if fb > 1e-4 and gi < 0.05:
            yy = pts[:, 0]
            w8 = np.clip((yy / max(h, 1e-3) - 0.45) / 0.35, 0, 1)
            w8 = w8 * w8 * (3 - 2 * w8) * (pts[:, 1] > z_sh - 0.35)
            pts[:, 1] = pts[:, 1] + fb * w8
        right = np.column_stack([np.full(len(pts), (s[i] - 0.5) * L), pts[:, 0], pts[:, 1]])
        left = right[::-1].copy(); left[:, 1] *= -1
        rows.append(np.concatenate([right, left[1:]]))
    P = np.array(rows)
    zc = (zs + zb) / 2

    def centre(Q):
        c = np.zeros_like(Q); c[..., 2] = np.interp(Q[..., 0], (s - 0.5) * L, zc) * 0.6 + 0.2; return c
    N = grid_normals(P, centre)
    # close the ends: rows at s=0/1 already collapse to y≈0
    mesh.add_grid(P, N, P_BODY)
    return dict(s=s, hw=hw, zs=zs, g=g, zb=zb)


def revolve_tyre(mesh, cx, cy, R, tw, side):
    # rounded-rectangle profile (radius r, axial y), revolved about the y axis
    prof = []
    rs = 0.05
    for t in np.linspace(0, 1, 6): prof.append((-tw / 2, R * 0.62 + (R - rs - R * 0.62) * t))
    for t in np.linspace(0, 1, 6):
        a = t * math.pi / 2; prof.append((-tw / 2 + rs - rs * math.cos(a), R - rs + rs * math.sin(a)))
    for t in np.linspace(0, 1, 6): prof.append((-tw / 2 + rs + (tw - 2 * rs) * t, R))
    for t in np.linspace(0, 1, 6):
        a = t * math.pi / 2; prof.append((tw / 2 - rs + rs * math.sin(a), R - rs + rs * math.cos(a)))
    for t in np.linspace(0, 1, 6): prof.append((tw / 2, R - rs - (R - rs - R * 0.62) * t))
    prof = np.array(prof)
    th = np.linspace(0, 2 * math.pi, 40)
    P = np.zeros((len(th), len(prof), 3));
    for i, a in enumerate(th):
        P[i, :, 0] = cx + prof[:, 1] * math.cos(a)
        P[i, :, 2] = R + prof[:, 1] * math.sin(a)
        P[i, :, 1] = cy + prof[:, 0] * side
    N = grid_normals(P, lambda Q: np.stack([np.full(Q.shape[:2], cx), Q[..., 1] * 0 + cy, np.full(Q.shape[:2], R)], axis=2))
    mesh.add_grid(P, N, P_TYRE)
    # rim face (outer disc)
    rr = np.linspace(0, R * 0.62, 6)
    P = np.zeros((len(th), len(rr), 3))
    for i, a in enumerate(th):
        P[i, :, 0] = cx + rr * math.cos(a); P[i, :, 2] = R + rr * math.sin(a); P[i, :, 1] = cy + side * (tw / 2 - 0.02)
    N = np.zeros_like(P); N[..., 1] = side
    mesh.add_grid(P, N, P_TYRE)


def ellipsoid(mesh, c, r, part, nu=18, nv=12):
    u = np.linspace(0, 2 * math.pi, nu); v = np.linspace(-math.pi / 2, math.pi / 2, nv)
    U, Vv = np.meshgrid(u, v, indexing='ij')
    P = np.stack([c[0] + r[0] * np.cos(Vv) * np.cos(U), c[1] + r[1] * np.cos(Vv) * np.sin(U), c[2] + r[2] * np.sin(Vv)], axis=2)
    N = np.stack([np.cos(Vv) * np.cos(U) / r[0], np.cos(Vv) * np.sin(U) / r[1], np.sin(Vv) / r[2]], axis=2)
    N /= np.linalg.norm(N, axis=2, keepdims=True)
    mesh.add_grid(P, N, part)


def rounded_box(mesh, x0, x1, y0, y1, z0, z1, rad, part, n=6):
    """Box with rounded vertical and top edges (superellipse section lofted along x)."""
    cy, cz = (y0 + y1) / 2, (z0 + z1) / 2
    hy, hz = (y1 - y0) / 2, (z1 - z0) / 2
    ring = []
    m = 64
    for t in np.linspace(0, 2 * math.pi, m):
        c, s_ = math.cos(t), math.sin(t)
        e = 2 / 12
        ring.append((cy + hy * np.sign(c) * abs(c) ** e, cz + hz * np.sign(s_) * abs(s_) ** e))
    ring = np.array(ring)
    xs = list(np.linspace(0, 1, n)) + list(np.linspace(0, 1, 6)[1:-1] * 0 + 0)  # placeholder
    stations = []
    for t in np.linspace(0, 1, n):  # rear cap round
        a = t * math.pi / 2; stations.append((x0 + rad - rad * math.cos(a), 0.0 + math.sin(a)))
    stations.append(((x0 + x1) / 2, 1.0))
    for t in np.linspace(0, 1, n):
        a = t * math.pi / 2; stations.append((x1 - rad + rad * math.sin(a), math.cos(a)))
    P = []
    for x, k in stations:
        kk = max(k, 1e-3) ** 0.5
        P.append(np.column_stack([np.full(m, x), cy + (ring[:, 0] - cy) * kk, cz + (ring[:, 1] - cz) * kk]))
    P = np.array(P)
    N = grid_normals(P, lambda Q: np.stack([np.full(Q.shape[:2], (x0 + x1) / 2), np.full(Q.shape[:2], cy), np.full(Q.shape[:2], cz)], axis=2))
    mesh.add_grid(P, N, part)


def build_vehicle(name):
    sp = SPECS[name]
    mesh = Mesh()
    L, W = sp['L'], sp['W']
    if sp.get('truck'):
        prof = build_body(sp, mesh, (0.70, 1.0), 90)
        # cargo box + chassis
        rounded_box(mesh, -L / 2, (0.715 - 0.5) * L, -W / 2, W / 2, 0.62, 3.05, 0.05, P_BOX)
        rounded_box(mesh, -L / 2 + 0.02, (0.74 - 0.5) * L, -W / 2 + 0.25, W / 2 - 0.25, 0.32, 0.66, 0.04, P_CHASSIS)
    else:
        prof = build_body(sp, mesh)
    # tyres
    R, tw = sp['R'], sp['tw']
    for a in sp['axles']:
        x = (a - 0.5) * L
        hw_a = float(np.interp(a, prof['s'], prof['hw'])) if not sp.get('truck') or a > 0.7 else W / 2
        cy = hw_a - tw / 2 + 0.03
        for side in (-1, 1):
            revolve_tyre(mesh, x, side * cy, R, tw, side)
            if sp.get('truck') and a < 0.5:  # tandem rear axle
                revolve_tyre(mesh, x + 2 * R + 0.12, side * cy, R, tw, side)
    # mirrors at the base of the A-pillar
    r1 = sp['roof'][-1][0]
    ms = r1 - 0.035 if not sp.get('van') else r1 - 0.02
    zs_m = float(pchip(sp['shoulder'], ms))
    hw_m = float(np.interp(ms, prof['s'], prof['hw']))
    size = 0.11 if not (sp.get('van') or sp.get('truck')) else 0.125
    for side in (-1, 1):
        ellipsoid(mesh, ((ms - 0.5) * L, side * (hw_m + size * 0.85), zs_m + 0.10), (size * 0.55, size * 1.05, size * 0.55), P_MIRROR)
    if sp.get('wing'):
        x = (0.035 - 0.5) * L
        zs_w = float(pchip(sp['shoulder'], 0.05))
        rounded_box(mesh, x - 0.10, x + 0.16, -W * 0.44, W * 0.44, zs_w + 0.12, zs_w + 0.17, 0.03, P_WING)
        for side in (-1, 1):
            rounded_box(mesh, x - 0.02, x + 0.10, side * W * 0.30 - 0.025, side * W * 0.30 + 0.025, zs_w - 0.02, zs_w + 0.14, 0.01, P_WING)
    if sp.get('rails'):
        s0, s1 = 0.16, 0.56
        zr = float(pchip(sp['roof'], 0.36))
        for side in (-1, 1):
            hwr = float(np.interp(0.36, prof['s'], prof['hw'])) * sp['cabin'] - 0.10
            rounded_box(mesh, (s0 - 0.5) * L, (s1 - 0.5) * L, side * hwr - 0.025, side * hwr + 0.025, zr + 0.02, zr + 0.07, 0.02, P_RAIL)
    return mesh.done(), prof


# ---------------------------------------------------------------- rasteriser
def project(P):
    """World → (screen x metres, screen up metres, depth)."""
    return P[..., 1], P[..., 0] * SA + P[..., 2] * CA, P @ D


def rasterise(tris, norms, parts, bounds, ppm, local=None):
    """local = (tris_local, norms_local): car-space copies for materials when
    the car is rotated (turntable); returned as extra buffers."""
    (x0, x1, u0, u1) = bounds
    Wp = int(math.ceil((x1 - x0) * ppm)); Hp = int(math.ceil((u1 - u0) * ppm))
    zbuf = np.full((Hp, Wp), np.inf)
    nbuf = np.zeros((Hp, Wp, 3)); pbuf = np.zeros((Hp, Wp, 3)); part = np.zeros((Hp, Wp), np.int16)
    if local is not None:
        lp_buf = np.zeros((Hp, Wp, 3)); ln_buf = np.zeros((Hp, Wp, 3))
    sx, su, dep = project(tris)
    X = (sx - x0) * ppm; Y = (u1 - su) * ppm
    for i in range(len(tris)):
        xa, ya = X[i], Y[i]
        mnx = max(int(math.floor(xa.min())), 0); mxx = min(int(math.ceil(xa.max())), Wp - 1)
        mny = max(int(math.floor(ya.min())), 0); mxy = min(int(math.ceil(ya.max())), Hp - 1)
        if mnx > mxx or mny > mxy: continue
        area = (xa[1] - xa[0]) * (ya[2] - ya[0]) - (xa[2] - xa[0]) * (ya[1] - ya[0])
        if abs(area) < 1e-9: continue
        gx, gy = np.meshgrid(np.arange(mnx, mxx + 1) + 0.5, np.arange(mny, mxy + 1) + 0.5)
        w0 = ((xa[1] - gx) * (ya[2] - gy) - (xa[2] - gx) * (ya[1] - gy)) / area
        w1 = ((xa[2] - gx) * (ya[0] - gy) - (xa[0] - gx) * (ya[2] - gy)) / area
        w2 = 1 - w0 - w1
        inside = (w0 >= -1e-6) & (w1 >= -1e-6) & (w2 >= -1e-6)
        if not inside.any(): continue
        z = w0 * dep[i, 0] + w1 * dep[i, 1] + w2 * dep[i, 2]
        sub = zbuf[mny:mxy + 1, mnx:mxx + 1]
        win = inside & (z < sub)
        if not win.any(): continue
        sub[win] = z[win]
        ww = np.stack([w0[win], w1[win], w2[win]], axis=1)
        nbuf[mny:mxy + 1, mnx:mxx + 1][win] = ww @ norms[i]
        pbuf[mny:mxy + 1, mnx:mxx + 1][win] = ww @ tris[i]
        part[mny:mxy + 1, mnx:mxx + 1][win] = parts[i]
        if local is not None:
            lp_buf[mny:mxy + 1, mnx:mxx + 1][win] = ww @ local[0][i]
            ln_buf[mny:mxy + 1, mnx:mxx + 1][win] = ww @ local[1][i]
    nl = np.linalg.norm(nbuf, axis=2, keepdims=True)
    nbuf = np.where(nl > 0, nbuf / np.maximum(nl, 1e-9), nbuf)
    if local is not None:
        ll = np.linalg.norm(ln_buf, axis=2, keepdims=True)
        ln_buf = np.where(ll > 0, ln_buf / np.maximum(ll, 1e-9), ln_buf)
        return zbuf, nbuf, pbuf, part, lp_buf, ln_buf
    return zbuf, nbuf, pbuf, part


# ---------------------------------------------------------------- materials per pixel
def assign_materials(name, sp, prof, n, p, part):
    L, W = sp['L'], sp['W']
    H, Wd = part.shape
    mat = np.zeros(part.shape, np.int16)
    x, y, z = p[..., 0], p[..., 1], p[..., 2]
    ay = np.abs(y)
    s = x / L + 0.5
    hw = np.interp(s, prof['s'], prof['hw']); zs = pchip(sp['shoulder'], s); g = np.interp(s, prof['s'], prof['g'])
    zb = np.interp(s, prof['s'], prof['zb'])
    nx, ny, nz = n[..., 0], n[..., 1], n[..., 2]
    body = part == P_BODY
    mat[body] = M_PAINT
    gmax = prof['g'].max()
    above = body & (z > zs + 0.03) & (g > 0.02)
    r0, r1 = sp['roof'][0][0], sp['roof'][-1][0]
    rs = np.array([q[0] for q in sp['roof']]); rz = np.array([q[1] for q in sp['roof']])
    top = rz.max()
    full = (g > gmax * 0.93)
    wc = hw * sp['cabin']
    # glass everywhere on the cabin …
    mat[above] = M_GLASS
    # … except the roof panel …
    roof_panel = above & full & (nz > 0.80) & (ay < wc - 0.06)
    mat[roof_panel] = M_PAINT
    # … pillars: where the roof edge rounds over (between roof and side glass)
    edge = above & (np.abs(ny) > 0.28) & (np.abs(ny) < 0.80) & (nz > 0.35)
    mat[edge] = M_PAINT
    # A-pillar & C-pillar bands at the ends of the side glass
    s_front_glass = rs[np.argmax(rz >= top * 0.97)] if True else 0
    fwd = s > (rs[-2] + rs[-1]) / 2 - 0.01
    a_pillar = above & (np.abs(ny) > 0.45) & (s > rs[-2] - 0.02) & (s < rs[-2] + 0.03)
    mat[a_pillar] = M_PAINT
    if sp.get('hatchback'):
        c_pillar = above & (np.abs(ny) > 0.45) & (s < rs[1] + 0.06)
    else:
        c_pillar = above & (np.abs(ny) > 0.45) & (s < rs[1] + 0.035)
    mat[c_pillar] = M_PAINT
    if 'bpillar' in sp:
        bp = above & (np.abs(ny) > 0.55) & (np.abs(s - sp['bpillar']) * L < 0.06)
        mat[bp] = M_TRIM
    if sp.get('chrome'):
        belt = body & (np.abs(ny) > 0.5) & (z > zs - 0.005) & (z < zs + 0.045) & (g > 0.05)
        mat[belt] = M_CHROME
    # black window surround (thin) on side glass edge
    sideglass = (mat == M_GLASS) & (np.abs(ny) > 0.55)
    surround = sideglass & ((z < zs + 0.06) | (z > zs + g - 0.12))
    mat[surround] = M_TRIM
    # rear face
    rear = body & (nx < -0.40)
    tail_z0, tail_z1 = zs - 0.23, zs - 0.07
    if sp.get('van'): tail_z0, tail_z1 = zb + 0.32, zb + 0.75
    tail = rear & (z > tail_z0) & (z < tail_z1) & (ay > hw * (0.50 if sp.get('lightbar') else 0.56)) & ~above
    if sp.get('van'):
        tail = rear & (z > tail_z0) & (z < tail_z1) & (ay > hw * 0.80)
    mat[tail] = M_TAIL
    if sp.get('lightbar'):
        lb = rear & (z > zs - 0.17) & (z < zs - 0.13) & (ay <= hw * 0.50) & ~above
        mat[lb] = M_LIGHTBAR
    elif not sp.get('van') and not sp.get('truck'):
        gar = rear & (z > zs - 0.18) & (z < zs - 0.12) & (ay <= hw * 0.50) & ~above
        mat[gar] = M_CHROME if sp.get('chrome') else M_TRIM
    if sp.get('plate'):
        pz0 = zs - 0.46 if not sp.get('van') else zb + 0.20
        plate = rear & (ay < 0.25) & (z > pz0) & (z < pz0 + 0.13)
        mat[plate] = M_PLATE
    diff_h = 0.20 if not sp.get('cladding') else 0.34
    diffuser = body & (nx < -0.25) & (z < zb + diff_h)
    mat[diffuser] = M_GRILLE if name in ('player', 'coupe') else M_TRIM
    ex = sp.get('exhaust', 0)
    if ex:
        centres = {1: [0.42], 2: [0.40], 4: [0.30, 0.42]}[ex] if name != 'player' else [0.10, 0.22]
        sides = (-1,) if ex == 1 else (-1, 1)
    if sp.get('exhaust_pos'):
        ex, centres, sides = 2, sp['exhaust_pos'], (-1, 1)
    if ex:
        for c in centres:
            for sd in sides:
                e = rear & (((y - sd * c) ** 2) / 0.05 ** 2 + ((z - (zb + 0.10)) ** 2) / 0.035 ** 2 < 1)
                mat[e] = M_EXHAUST
    if sp.get('louvers'):
        l0, l1 = sp['louvers']
        lv = body & ~above & (nz > 0.5) & (s > l0) & (s < l1) & (ay < hw * 0.55)
        mat[lv] = M_LOUVER
    # front: headlights + grille
    front = body & (nx > 0.25) & ~above
    head = body & ~above & (s > 0.92) & (nx > 0.15) & (z > zs - 0.11) & (z < zs - 0.01) & (ay > hw * 0.58) & (ay < hw * 0.90)
    mat[head] = M_HEAD
    grille = front & (ay < hw * 0.48) & (z > zb + 0.10) & (z < zs - 0.12)
    mat[grille] = M_GRILLE
    # lower front intake band (visible in the garage's front views)
    intake = front & (s > 0.93) & (ay < hw * 0.86) & (z > zb + 0.02) & (z < zb + 0.16)
    mat[intake] = M_GRILLE
    # lower body: black rocker / SUV cladding
    rock_h = 0.10 if not sp.get('cladding') else 0.26
    rocker = body & (z < zb + rock_h) & (mat == M_PAINT)
    mat[rocker] = M_TRIM
    if sp.get('cladding'):
        for a in sp['axles']:
            arch = body & (np.abs(ny) > 0.3) & (((x - (a - 0.5) * L) ** 2 + (z - sp['R']) ** 2) < (sp['R'] + 0.10) ** 2) & (mat == M_PAINT)
            mat[arch] = M_TRIM
    # player stripes on painted top + rear surfaces
    if sp.get('stripes'):
        painted = mat == M_PAINT
        st = painted & (ay > 0.05) & (ay < 0.16)
        mat[st] = M_STRIPE
        lime = painted & (ay >= 0.16) & (ay < 0.185)
        mat[lime] = M_LIME
    # other parts
    mat[part == P_TYRE] = M_TYRE
    rimz = (part == P_TYRE) & (np.abs(ny) > 0.9) & (((x - np.round(x / 0.001) * 0.001) == 0) | True)
    mat[part == P_MIRROR] = M_PAINT
    mat[(part == P_MIRROR) & (nx < -0.45)] = M_GLASS
    mat[(part == P_MIRROR) & (z < zs + 0.06)] = M_TRIM
    mat[part == P_WING] = M_CARBON
    mat[part == P_RAIL] = M_CHROME
    mat[part == P_BOX] = M_BOX
    mat[part == P_CHASSIS] = M_TRIM
    if sp.get('truck'):
        box = part == P_BOX
        bx = box & (nx < -0.5)
        mat[bx & (z < 0.95) & (ay > W / 2 - 0.30)] = M_TAIL
        mat[bx & (z >= 0.95) & (np.abs(y) < 0.012)] = M_TRIM  # rear door seam
        mat[box & (z < 0.70)] = M_TRIM
    # panel gaps (darkening factor)
    gap = np.ones(part.shape)
    for sg, kind in sp.get('gaps', []):
        if kind == 'side':
            m = body & (np.abs(ny) > 0.45) & (np.abs(s - sg) * L < 0.006) & (z < zs + 0.01)
        else:
            m = body & (nz > 0.4) & (np.abs(s - sg) * L < 0.006) & ~above
        gap[m] = 0.45
    return mat, gap


# ---------------------------------------------------------------- shading
def env(R):
    """Studio-style environment: bright sky with soft-box strips, dark road."""
    rz = R[..., 2]; rx = R[..., 0]; ry = R[..., 1]
    sky = 0.62 + 0.22 * (1 - np.clip(rz, 0, 1))
    strip = 1.7 * smoothstep(0.17, 0.09, np.abs(ry)) * smoothstep(0.80, 0.86, rz) * smoothstep(0.99, 0.93, rz)
    side = 1.3 * smoothstep(0.55, 0.75, np.abs(ry)) * smoothstep(0.12, 0.25, rz) * smoothstep(0.6, 0.4, rz)
    horizon = 0.9 * np.exp(-(rz / 0.07) ** 2)
    ground = 0.07 + 0.05 * np.clip(-rz, 0, 1)
    I = np.where(rz > 0, sky + strip + side, ground) + horizon
    tint = np.stack([0.92 + 0 * I, 0.96 + 0 * I, 1.0 + 0 * I], axis=-1)
    return I, tint


def shade(name, sp, prof, n, p, part, mat, gap):
    H, W_ = part.shape
    nn = n
    ndl = np.clip((nn * SUN).sum(-1), 0, 1)
    ndv = np.clip((nn * V).sum(-1), 0, 1)
    z = p[..., 2]
    ao = 0.55 + 0.45 * smoothstep(0.05, 0.55, z)
    amb = (0.40 + 0.24 * nn[..., 2]) * ao
    Lv = amb + 0.62 * ndl
    R = D - 2 * (nn * D).sum(-1, keepdims=True) * nn
    I, tint = env(R)
    F = 0.05 + 0.95 * (1 - ndv) ** 5
    spec_sun = np.clip((nn * HALF).sum(-1), 0, 1) ** 220 * 3.0
    base = np.zeros((H, W_, 3)); spec_a = np.zeros((H, W_)); spec_c = np.ones((H, W_, 3))
    mask = np.zeros((H, W_))

    def setc(m, col):
        base[m] = col[m] if col.ndim == 3 else col

    paintish = (mat == M_PAINT) | (mat == M_STRIPE) | (mat == M_LIME)
    lum = np.clip(Lv * gap, 0, 1.08)
    base[mat == M_PAINT] = np.repeat(lum[..., None], 3, -1)[mat == M_PAINT]
    mask[mat == M_PAINT] = 1
    st = mat == M_STRIPE
    base[st] = (np.array([0.06, 0.065, 0.07]) * lum[..., None])[st]
    lm = mat == M_LIME
    base[lm] = (np.array([0.78, 1.0, 0.0]) * np.clip(lum, 0, 1)[..., None])[lm]
    # clear coat over paint-like surfaces
    cc = np.clip(F * np.clip(I - 0.5, 0, None) * 2.2 + 0.02 + spec_sun, 0, 1) * gap
    spec_a[paintish] = cc[paintish]
    spec_c[paintish] = tint[paintish]
    # glass: dark tint + strong reflection
    gl = mat == M_GLASS
    Fg = 0.16 + 0.84 * (1 - ndv) ** 3
    # sky seen in the glass + a soft diagonal sheen so large windows never read as holes
    sheen = 0.20 * smoothstep(0.10, 0.0, np.abs(((p[..., 0] * 0.9 + p[..., 1]) % 0.9) - 0.45) - 0.05)
    refl = np.clip(I * (0.30 + 0.70 * Fg) + sheen, 0, 1.2)[..., None] * np.array([0.70, 0.80, 0.92])
    gcol = np.array([0.03, 0.04, 0.055]) * Lv[..., None] + refl * 0.42 + spec_sun[..., None]
    base[gl] = np.clip(gcol, 0, 1)[gl]
    tr = (mat == M_TRIM) | (mat == M_GRILLE) | (mat == M_CARBON) | (mat == M_LOUVER)
    tcol = np.array([0.045, 0.048, 0.052]) * Lv[..., None] + (F * I * 0.35 + spec_sun * 0.5)[..., None]
    gm = mat == M_GRILLE
    tcol_g = tcol * (0.7 + 0.3 * (np.sin(p[..., 1] * 140) > 0))[..., None]
    base[tr] = np.clip(tcol, 0, 1)[tr]
    base[gm] = np.clip(tcol_g, 0, 1)[gm]
    lvm = mat == M_LOUVER  # slats across the engine cover
    slat = (0.55 + 0.6 * (np.sin(p[..., 0] * 2 * math.pi / 0.045) > 0.2))[..., None]
    base[lvm] = np.clip(tcol * slat + 0.03, 0, 1)[lvm]
    spec_a[lvm] = np.clip(F * I * 0.5, 0, 1)[lvm]
    ch = (mat == M_CHROME) | (mat == M_EXHAUST)
    ccol = np.clip(I * 0.62 + 0.06, 0, 1.1)[..., None] * np.array([0.92, 0.94, 0.97])
    base[ch] = np.clip(ccol * np.where(mat == M_EXHAUST, 0.55, 1.0)[..., None], 0, 1)[ch]
    tl = mat == M_TAIL
    # tail-light lens: emissive core, darker rim, specular glint
    ay = np.abs(p[..., 1])
    lens = np.array([0.80, 0.05, 0.06]) * (0.75 + 0.35 * Lv)[..., None] + (spec_sun * 0.8 + F * I * 0.3)[..., None]
    base[tl] = np.clip(lens, 0, 1)[tl]
    lb = mat == M_LIGHTBAR
    base[lb] = np.array([0.95, 0.12, 0.10])
    hl = mat == M_HEAD
    hcol = np.array([0.42, 0.46, 0.52]) * (0.45 + 0.45 * Lv)[..., None] + (I * 0.22 + spec_sun)[..., None]
    base[hl] = np.clip(hcol, 0, 1)[hl]
    ty = mat == M_TYRE
    base[ty] = (np.array([0.055, 0.055, 0.06]) * (0.6 + 0.7 * Lv)[..., None])[ty]
    pl = mat == M_PLATE
    base[pl] = (np.array([0.86, 0.87, 0.84]) * np.clip(Lv, 0, 1)[..., None])[pl]
    bx = mat == M_BOX
    rib = 0.93 + 0.07 * (np.sin(p[..., 0] * 2 * math.pi / 0.16) > 0.6)
    base[bx] = (np.array([0.86, 0.87, 0.88]) * np.clip(Lv * rib, 0, 1)[..., None])[bx]
    spec_a[bx] = np.clip(F * I * 0.4 + spec_sun * 0.4, 0, 1)[bx]
    emis = np.zeros((H, W_)); emis[tl] = 0.55; emis[lb] = 1.0
    return base, mask, spec_a, spec_c, emis


def blur(a, r):
    if r < 0.5: return a
    k = int(r * 3) | 1
    xs = np.arange(k) - k // 2
    w = np.exp(-(xs / r) ** 2 / 2); w /= w.sum()
    out = a
    for ax in (0, 1):
        out = np.apply_along_axis(lambda m: np.convolve(m, w, mode='same'), ax, out)
    return out


def downsample(a, f):
    H, W_ = a.shape[:2]
    H2, W2 = H // f, W_ // f
    a = a[:H2 * f, :W2 * f]
    return a.reshape(H2, f, W2, f, *a.shape[2:]).mean(axis=(1, 3))


# ---------------------------------------------------------------- shadows
def render_shadow(tris, bounds_fn):
    """Sun shadow on the ground + soft contact shadow, seen through the camera."""
    k = -tris[..., 2:3] / SUN[2]
    G = tris + k * SUN[None, None, :]          # projected onto z = 0
    G[..., 2] = 0
    gx, gu, _ = project(G)
    x0, x1, u0, u1 = bounds_fn(gx, gu)
    ppm = SH_PPM * 2
    Wp = int(math.ceil((x1 - x0) * ppm)); Hp = int(math.ceil((u1 - u0) * ppm))
    m = np.zeros((Hp, Wp))
    X = (gx - x0) * ppm; Y = (u1 - gu) * ppm
    for i in range(len(G)):
        xa, ya = X[i], Y[i]
        mnx = max(int(xa.min()), 0); mxx = min(int(math.ceil(xa.max())), Wp - 1)
        mny = max(int(ya.min()), 0); mxy = min(int(math.ceil(ya.max())), Hp - 1)
        if mnx > mxx or mny > mxy: continue
        area = (xa[1] - xa[0]) * (ya[2] - ya[0]) - (xa[2] - xa[0]) * (ya[1] - ya[0])
        if abs(area) < 1e-9: continue
        gxx, gyy = np.meshgrid(np.arange(mnx, mxx + 1) + 0.5, np.arange(mny, mxy + 1) + 0.5)
        w0 = ((xa[1] - gxx) * (ya[2] - gyy) - (xa[2] - gxx) * (ya[1] - gyy)) / area
        w1 = ((xa[2] - gxx) * (ya[0] - gyy) - (xa[0] - gxx) * (ya[2] - gyy)) / area
        inside = (w0 >= 0) & (w1 >= 0) & (1 - w0 - w1 >= 0)
        m[mny:mxy + 1, mnx:mxx + 1][inside] = 1
    return m, (x0, x1, u0, u1), ppm


def footprint(sp, prof, ppm, bounds):
    """Plan outline of the car on the ground (for the contact shadow)."""
    x0, x1, u0, u1 = bounds
    Wp = int(math.ceil((x1 - x0) * ppm)); Hp = int(math.ceil((u1 - u0) * ppm))
    gy, gu = np.meshgrid(x0 + (np.arange(Wp) + 0.5) / ppm, u1 - (np.arange(Hp) + 0.5) / ppm)
    gxw = gu / SA  # ground: up = x·sinα
    s = gxw / sp['L'] + 0.5
    hw = np.interp(s, prof['s'], prof['hw'], left=0, right=0)
    if sp.get('truck'):
        hw = np.where((s > 0) & (s < 0.72), sp['W'] / 2, hw)
    return (np.abs(gy) < hw).astype(float)


# ---------------------------------------------------------------- main
def render(name):
    sp = SPECS[name]
    (tris, norms, parts), prof = build_vehicle(name)
    sx, su, _ = project(tris)
    pad = 0.06
    bounds = (sx.min() - pad, sx.max() + pad, su.min() - pad, su.max() + pad)
    # symmetric horizontally so the sprite centre is the car centre
    hx = max(-bounds[0], bounds[1]); bounds = (-hx, hx, bounds[2], bounds[3])
    ppm = PPM * SS
    zbuf, n, p, part = rasterise(tris, norms, parts, bounds, ppm)
    cov = (part > 0).astype(float)
    mat, gap = assign_materials(name, sp, prof, n, p, part)
    base, mask, spec_a, spec_c, emis = shade(name, sp, prof, n, p, part, mat, gap)
    base *= cov[..., None]
    # tail-light glow (bloom) over the sprite, colour independent
    glow = np.clip(blur(emis, 0.05 * ppm) * 0.8, 0, 0.5) * (1 - cov * 0.75)
    spec_rgb = spec_c * spec_a[..., None]
    gcol = np.array([1.0, 0.16, 0.12])
    sa = spec_a + glow * (1 - spec_a)
    spec_rgb = spec_rgb + gcol * glow[..., None] * (1 - spec_a[..., None])
    # downsample (premultiplied)
    f = SS
    A = downsample(cov, f)
    B = downsample(base, f)
    M = downsample(mask * cov, f)
    Sa = downsample(sa, f); Srgb = downsample(spec_rgb, f)
    Hh, Ww = A.shape

    def to_img(rgb_pm, a):
        rgb = np.where(a[..., None] > 1e-4, rgb_pm / np.maximum(a[..., None], 1e-4), 0)
        arr = np.dstack([np.clip(rgb, 0, 1), np.clip(a, 0, 1)])
        return Image.fromarray((arr * 255 + 0.5).astype(np.uint8), 'RGBA')

    base_img = to_img(B, A)
    spec_img = to_img(Srgb, Sa)
    mask_img = Image.fromarray((np.dstack([np.ones_like(M), np.ones_like(M), np.ones_like(M), np.clip(M, 0, 1)]) * 255 + .5).astype(np.uint8), 'RGBA')
    atlas = Image.new('RGBA', (Ww * 3, Hh), (0, 0, 0, 0))
    atlas.paste(base_img, (0, 0)); atlas.paste(spec_img, (Ww, 0)); atlas.paste(mask_img, (Ww * 2, 0))
    atlas.save(os.path.join(OUT, f'{name}.webp'), 'WEBP', quality=90, alpha_quality=100, method=6)
    ax = -bounds[0] * PPM; ay = bounds[3] * PPM   # ground centre (0,0,0) in output pixels

    # ---- shadow
    def sb(gx, gu):
        return (min(gx.min(), -sp['W'] / 2) - 0.6, max(gx.max(), sp['W'] / 2) + 0.6,
                min(gu.min(), -sp['L'] / 2 * SA) - 0.6, max(gu.max(), sp['L'] / 2 * SA) + 0.6)
    sun, sbounds, sppm = render_shadow(tris, sb)
    contact = footprint(sp, prof, sppm, sbounds)
    sun = blur(sun, 0.16 * sppm); contact = blur(contact, 0.07 * sppm)
    sh = 1 - (1 - 0.62 * sun) * (1 - 0.85 * contact)
    sh = downsample(sh, 2)
    sh_img = Image.fromarray((np.dstack([np.zeros_like(sh)] * 3 + [np.clip(sh, 0, 1)]) * 255 + .5).astype(np.uint8), 'RGBA')
    sh_img.save(os.path.join(OUT, f'{name}-shadow.webp'), 'WEBP', quality=85, alpha_quality=90, method=6)
    sax = -sbounds[0] * SH_PPM; say = sbounds[3] * SH_PPM

    # footprint rows in the sprite (ground rectangle of the collision body) for tests
    meta = dict(ppm=PPM, w=Ww, h=Hh, ax=round(ax, 2), ay=round(ay, 2),
                shadow=dict(ppm=SH_PPM, w=sh_img.width, h=sh_img.height, ax=round(sax, 2), ay=round(say, 2)),
                body=dict(w=sp['W'], l=sp['L']), elev=round(math.degrees(ELEV), 2),
                tris=int(len(tris)))
    return meta


# ---------------------------------------------------------------- garage turntable
GARAGE = {'coupe': 'player', 'veloce': 'veloce', 'furia': 'furia', 'atlas': 'atlas', 'kestrel': 'kestrel'}
TT_FRAMES, TT_COLS, TT_ELEV, TT_PPM, TT_SS = 24, 6, 14.0, int(os.environ.get('LONGDRIVE_TT_PPM', 76)), 2   # 24 views = one every 15°
TT_QUALITY = int(os.environ.get('LONGDRIVE_TT_QUALITY', 72))


def rot_z(P, a):
    c, s_ = math.cos(a), math.sin(a)
    out = P.copy()
    out[..., 0] = P[..., 0] * c - P[..., 1] * s_
    out[..., 1] = P[..., 0] * s_ + P[..., 1] * c
    return out


def render_turntable(gid):
    """24 views around the car at a low showroom angle → one WebP atlas:
    rows of frames, three layers stacked (base / clear coat / paint mask),
    with a soft floor shadow baked into the base layer."""
    name = GARAGE[gid]
    sp = SPECS[name]
    (tris, norms, parts), prof = build_vehicle(name)
    # where the four tyres touch the floor (car space): the lowest tyre
    # vertices, grouped by corner — used for contact shadows
    tv = tris[parts == P_TYRE].reshape(-1, 3)
    low = tv[tv[:, 2] < tv[:, 2].min() + 0.03]
    contacts = []
    for sx_ in (-1, 1):
        for sy_ in (-1, 1):
            q = low[(np.sign(low[:, 0]) == sx_) & (np.sign(low[:, 1]) == sy_)]
            if len(q):
                contacts.append((q[:, 0].mean(), q[:, 1].mean()))
    set_camera(TT_ELEV)
    yaws = [math.radians(-125) + 2 * math.pi * k / TT_FRAMES for k in range(TT_FRAMES)]
    # frame bounds that fit every angle (shadow included), centred on the car
    ext = max(sp['L'], sp['W']) / 2 + 0.35
    hx = 0
    u_lo, u_hi = 1e9, -1e9
    for a in yaws:
        sx, su, _ = project(rot_z(tris, a))
        hx = max(hx, np.abs(sx).max())
        u_lo, u_hi = min(u_lo, su.min()), max(u_hi, su.max())
    hx = max(hx, ext) + 0.05
    u_lo = min(u_lo, -ext * SA) - 0.08
    bounds = (-hx, hx, u_lo, u_hi + 0.05)
    ppm = TT_PPM * TT_SS
    fw = int(math.ceil((bounds[1] - bounds[0]) * TT_PPM)); fh = int(math.ceil((bounds[3] - bounds[2]) * TT_PPM))
    rows = math.ceil(TT_FRAMES / TT_COLS)
    atlas = Image.new('RGBA', (fw * TT_COLS, fh * rows * 3), (0, 0, 0, 0))
    for k, a in enumerate(yaws):
        tw_ = rot_z(tris, a); nw = rot_z(norms, a)
        _, n, p, part, lp, ln = rasterise(tw_, nw, parts, bounds, ppm, local=(tris, norms))
        cov = (part > 0).astype(float)
        mat, gap = assign_materials(name, sp, prof, ln, lp, part)
        base, mask, spec_a, spec_c, emis = shade(name, sp, prof, n, lp, part, mat, gap)
        # floor shadow: the car's footprint on the ground, softened
        Hp, Wp = part.shape
        gy, gu = np.meshgrid(bounds[0] + (np.arange(Wp) + 0.5) / ppm, bounds[3] - (np.arange(Hp) + 0.5) / ppm)
        gx = gu / SA                               # ground point (camera space)
        c_, s_ = math.cos(-a), math.sin(-a)
        lx = gx * c_ - gy * s_; ly = gx * s_ + gy * c_   # back into car space
        hw = np.interp(lx / sp['L'] + 0.5, prof['s'], prof['hw'], left=0, right=0)
        foot = (np.abs(ly) < hw + 0.04).astype(float)
        soft = blur(foot, 0.22 * ppm) * 0.62 + blur(foot, 0.06 * ppm) * 0.42   # ambient occlusion under the body
        # contact shadows: dark, tight patches where each tyre meets the floor
        contact = np.zeros_like(soft)
        for (cx_, cy_) in contacts:
            d2 = (lx - cx_) ** 2 / 0.24 ** 2 + (ly - cy_) ** 2 / 0.13 ** 2   # tyre patch: long and narrow
            contact += np.exp(-d2) * 0.95 + np.exp(-d2 / 6.0) * 0.22
        sh = np.clip(np.maximum(soft, contact), 0, 0.96) * (1 - cov)
        base = base * cov[..., None]
        A = cov + sh                          # base layer alpha: car + shadow (black)
        spec_rgb = spec_c * spec_a[..., None]
        f = TT_SS
        Ad = downsample(A, f); Bd = downsample(base, f)
        Md = downsample(mask * cov, f); Sa = downsample(spec_a, f); Srgb = downsample(spec_rgb, f)

        def to_img(rgb_pm, al):
            rgb = np.where(al[..., None] > 1e-4, rgb_pm / np.maximum(al[..., None], 1e-4), 0)
            arr = np.dstack([np.clip(rgb, 0, 1), np.clip(al, 0, 1)])
            return Image.fromarray((arr * 255 + 0.5).astype(np.uint8), 'RGBA')

        cx, cy = (k % TT_COLS) * fw, (k // TT_COLS) * fh
        L0 = to_img(Bd, Ad).crop((0, 0, fw, fh))
        L1 = to_img(Srgb, Sa).crop((0, 0, fw, fh))
        L2 = Image.fromarray((np.dstack([np.ones_like(Md)] * 3 + [np.clip(Md, 0, 1)]) * 255 + .5).astype(np.uint8), 'RGBA').crop((0, 0, fw, fh))
        atlas.paste(L0, (cx, cy)); atlas.paste(L1, (cx, cy + fh * rows)); atlas.paste(L2, (cx, cy + 2 * fh * rows))
        print(f'  {gid} frame {k + 1}/{TT_FRAMES}', end='\r', flush=True)
    os.makedirs(os.path.join(OUT, '..', 'garage'), exist_ok=True)
    path = os.path.join(ART_ROOT, 'garage', f'{gid}.webp')
    atlas.save(path, 'WEBP', quality=TT_QUALITY, alpha_quality=80, method=6)
    set_camera(49.0)
    return dict(file=f'{gid}.webp', frames=TT_FRAMES, cols=TT_COLS, rows=rows, fw=fw, fh=fh, ppm=TT_PPM,
                ax=round(-bounds[0] * TT_PPM, 2), ay=round(bounds[3] * TT_PPM, 2), elev=TT_ELEV,
                bytes=os.path.getsize(path))


def main_garage(ids):
    path = os.path.join(ART_ROOT, 'garage', 'garage.json')
    meta = json.load(open(path)) if os.path.exists(path) else {}
    for gid in ids:
        meta[gid] = render_turntable(gid)
        print(f'{gid:8s} {meta[gid]["fw"]}x{meta[gid]["fh"]} x{TT_FRAMES}  {meta[gid]["bytes"] / 1024:.0f} KB')
    json.dump({k: meta[k] for k in GARAGE if k in meta}, open(path, 'w'), indent=1)


def main():
    if len(sys.argv) > 1 and sys.argv[1] == '--garage':
        main_garage(sys.argv[2:] or list(GARAGE))
        return
    names = sys.argv[1:] or list(SPECS)
    meta_path = os.path.join(OUT, 'vehicles.json')
    meta = json.load(open(meta_path)) if os.path.exists(meta_path) else {}
    meta['_'] = dict(elevationDeg=round(math.degrees(ELEV), 2), sinElev=round(SA, 5),
                     note='Generated by tools/render-vehicles.py. Anchor (ax, ay) = car ground centre in pixels.')
    for nm in names:
        m = render(nm)
        meta[nm] = m
        print(f'{nm:7s} {m["w"]}x{m["h"]}  tris {m["tris"]}  shadow {m["shadow"]["w"]}x{m["shadow"]["h"]}', flush=True)
    meta = {k: meta[k] for k in ['_'] + [k for k in SPECS if k in meta]}
    json.dump(meta, open(meta_path, 'w'), indent=1)


if __name__ == '__main__':
    main()
