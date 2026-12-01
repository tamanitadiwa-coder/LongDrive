#!/usr/bin/env python3
"""RETIRED for effects in Stage 2.6: LongDrive now uses real CC0 recordings (tools/build-sfx.py).
Only engine-low.mp3, engine-high.mp3 and wind.mp3 from this script remain, as placeholders
until real recordings replace them (see AUDIO_CREDITS.txt). Do not re-run it over assets/audio.

LongDrive — sound generator (Stage 2.2).

Every sound in the game is synthesised here from scratch (numpy/scipy),
so there are no third-party samples and no licensing questions. Output is
written to assets/audio/ as small MP3 files plus audio.json, which lists
loop points (loops are rendered as one exact period plus padding, so the
game can loop between loopStart/loopEnd with no click or gap, whatever
encoder delay the MP3 decoder adds).

Run:  python3 tools/gen-audio.py      (needs ffmpeg with libmp3lame)
"""
import json, math, os, subprocess, tempfile, wave
import numpy as np
from scipy import signal

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets', 'audio')
SR = 44100
rng = np.random.default_rng(20261201)


# ------------------------------------------------------------------ helpers
def t_axis(sec):
    return np.arange(int(sec * SR)) / SR


def env_adsr(n, a, d, s, r, sus_len=None):
    a, d, r = int(a * SR), int(d * SR), int(r * SR)
    sl = n - a - d - r if sus_len is None else int(sus_len * SR)
    sl = max(sl, 0)
    e = np.concatenate([np.linspace(0, 1, a, endpoint=False), np.linspace(1, s, d, endpoint=False),
                        np.full(sl, s), np.linspace(s, 0, r)])
    return np.pad(e, (0, max(0, n - len(e))))[:n]


def exp_env(n, tau, attack=0.002):
    t = np.arange(n) / SR
    return np.minimum(1, t / max(attack, 1e-4)) * np.exp(-t / tau)


def bp(x, lo, hi, order=2):
    sos = signal.butter(order, [lo, hi], btype='band', fs=SR, output='sos')
    return signal.sosfilt(sos, x)


def lp(x, f, order=2):
    return signal.sosfilt(signal.butter(order, f, btype='low', fs=SR, output='sos'), x)


def hp(x, f, order=2):
    return signal.sosfilt(signal.butter(order, f, btype='high', fs=SR, output='sos'), x)


def sweep_bp(x, f0, f1, q=1.2, steps=64, curve=1.0):
    """Band-pass whose centre frequency glides from f0 to f1 (block-wise, crossfaded)."""
    n = len(x); out = np.zeros(n)
    edges = np.linspace(0, n, steps + 1).astype(int)
    for i in range(steps):
        a, b = edges[i], edges[i + 1]
        u = (i / (steps - 1)) ** curve
        fc = f0 * (f1 / f0) ** u
        lo, hi = fc / (1 + 1 / q), min(fc * (1 + 1 / q), SR / 2 - 100)
        sos = signal.butter(2, [lo, hi], btype='band', fs=SR, output='sos')
        pad = min(a, 2048)
        seg = signal.sosfilt(sos, x[a - pad:b])[pad:]
        out[a:b] = seg
    return out


def norm(x, peak=0.89):
    m = np.max(np.abs(x))
    return x * (peak / m) if m > 0 else x


def fade(x, fin=0.002, fout=0.01):
    a, b = int(fin * SR), int(fout * SR)
    if a: x[:a] *= np.linspace(0, 1, a)
    if b: x[-b:] *= np.linspace(1, 0, b)
    return x


def periodic_noise(n):
    return rng.standard_normal(n)


def shape_periodic(x, fn):
    """Filter a period-length signal circularly (result stays periodic)."""
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    return np.fft.irfft(X * fn(f), len(x))


def reverb(x, mix=0.25, decay=1.4, sr=SR):
    """Small Schroeder reverb (mono)."""
    combs = [1557, 1617, 1491, 1422, 1277, 1356]
    out = np.zeros(len(x) + int(decay * sr))
    xin = np.pad(x, (0, len(out) - len(x)))
    acc = np.zeros_like(out)
    for d in combs:
        g = 10 ** (-3 * d / (decay * sr))
        b = np.zeros(d + 1); b[0] = 1
        a = np.zeros(d + 1); a[0] = 1; a[d] = -g
        acc += signal.lfilter(b, a, xin)
    acc /= len(combs)
    for d, g in ((225, 0.7), (556, 0.7), (441, 0.7)):
        b = np.zeros(d + 1); b[0] = -g; b[d] = 1
        a = np.zeros(d + 1); a[0] = 1; a[d] = -g
        acc = signal.lfilter(b, a, acc)
    acc = lp(acc, 6000)
    return xin * (1 - mix) + acc * mix


def write(name, x, bitrate='96k', channels=1, loop=None):
    os.makedirs(OUT, exist_ok=True)
    x = np.clip(x, -1, 1)
    with tempfile.TemporaryDirectory() as td:
        wav = os.path.join(td, 'a.wav')
        with wave.open(wav, 'wb') as w:
            w.setnchannels(channels); w.setsampwidth(2); w.setframerate(SR)
            data = (x * 32767).astype('<i2')
            w.writeframes(data.tobytes())
        dst = os.path.join(OUT, name + '.mp3')
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', wav, '-codec:a', 'libmp3lame', '-b:a', bitrate,
                        '-ac', str(channels), dst], check=True)
    info = dict(file=f'{name}.mp3', sec=round(len(x) / SR / (1 if channels == 1 else 1), 3))
    if loop: info.update(loopStart=round(loop[0], 4), loopEnd=round(loop[1], 4))
    return info


def looped(period_sig, pad_sec=0.35):
    """period → [tail pad | period | period | head pad]; loop [pad, pad+P]."""
    P = len(period_sig)
    pad = int(pad_sec * SR)
    tiled = np.concatenate([period_sig[-pad:], period_sig, period_sig[:pad]])
    return tiled, (pad / SR, (pad + P) / SR)


# ------------------------------------------------------------------ engine
def engine_layer(f_fire, period_s, bright):
    """Firing pulses (each a damped resonance + combustion noise), circular so the loop is exact."""
    n = int(period_s * SR)
    cycles = int(round(f_fire * period_s))
    f_fire = cycles / period_s
    out = np.zeros(n)
    plen = int(SR / f_fire * 3)
    tp = np.arange(plen) / SR
    for k in range(cycles):
        amp = 1 + 0.18 * rng.standard_normal() + 0.25 * math.sin(2 * math.pi * k * 2 / cycles)
        res = (95 if not bright else 240) * (1 + 0.03 * rng.standard_normal())
        tau = 0.010 if not bright else 0.0045
        pulse = np.sin(2 * math.pi * res * tp) * np.exp(-tp / tau)
        pulse += 0.6 * np.sin(2 * math.pi * res * 2.03 * tp) * np.exp(-tp / (tau * 0.6))
        nz = rng.standard_normal(plen) * np.exp(-tp / (tau * 0.7)) * (0.30 if not bright else 0.22)
        pulse = (pulse + nz) * amp
        start = int(k * SR / f_fire)
        idx = (start + np.arange(plen)) % n
        np.add.at(out, idx, pulse)
    if bright:
        out = shape_periodic(out, lambda f: (f > 120) * (1 / (1 + (f / 2400) ** 4)) * (1 + 0.8 * np.exp(-((f - 900) / 400) ** 2)))
        # faint intake whine (harmonic of the firing rate)
        t = np.arange(n) / SR
        out += 0.05 * np.max(np.abs(out)) * np.sin(2 * math.pi * f_fire * 8 * t)
    else:
        out = shape_periodic(out, lambda f: (f > 25) * 1 / (1 + (f / 700) ** 4))
    return norm(out, 0.8)


def wind_loop(period_s):
    n = int(period_s * SR)
    x = periodic_noise(n)
    x = shape_periodic(x, lambda f: (f > 80) * (1 / (1 + (f / 1800) ** 2)) * (1 + 0.6 * np.exp(-((f - 450) / 250) ** 2)))
    # slow, periodic gusting
    t = np.arange(n) / SR
    x *= 0.85 + 0.15 * np.sin(2 * math.pi * t / period_s) + 0.08 * np.sin(2 * math.pi * 3 * t / period_s + 1)
    return norm(x, 0.7)


# ------------------------------------------------------------------ one-shots
def whoosh(dur, f0, f1, rise, seed_shift=0, air=0.0):
    n = int(dur * SR)
    x = rng.standard_normal(n)
    y = sweep_bp(x, f0, f1, q=1.1, curve=0.8)
    t = np.arange(n) / SR
    e = np.where(t < rise, (t / rise) ** 2, np.exp(-(t - rise) / (dur * 0.22)))
    y = y * e
    if air:
        y += air * hp(x, 4500) * e ** 2
    # low body (doppler rumble of a passing car)
    body = lp(rng.standard_normal(n), 220) * e
    return y + 0.35 * norm(body, 1) * np.max(np.abs(y))


def near_miss(variant):
    dur = 0.5
    y = whoosh(dur, 3800 if variant == 0 else 3300, 700, 0.075, air=0.25)
    n = len(y); t = np.arange(n) / SR
    # soft tonal "fwip" gliding down (gives the reward its character)
    f = 1500 * (0.55 ** (t / 0.25)) * (1.0 if variant == 0 else 1.12)
    ph = 2 * math.pi * np.cumsum(f) / SR
    tone = np.sin(ph) * exp_env(n, 0.09, 0.004) * 0.18
    out = norm(y, 1) + tone
    return fade(norm(out), 0.001, 0.03)


def crash():
    dur = 1.7
    n = int(dur * SR); t = np.arange(n) / SR
    # low thump
    f = 70 * np.exp(-t / 0.12) + 34
    thump = np.sin(2 * math.pi * np.cumsum(f) / SR) * exp_env(n, 0.22, 0.002)
    # crunch: noise bursts through resonant metal bands
    crunch = np.zeros(n)
    for k in range(6):
        st = int((0.0 + 0.018 * k + 0.01 * rng.random()) * SR)
        ln = int(0.25 * SR)
        b = rng.standard_normal(ln) * exp_env(ln, 0.05 + 0.03 * rng.random(), 0.001)
        crunch[st:st + ln] += b[:max(0, min(ln, n - st))] * (1 - k * 0.12)
    crunch = bp(crunch, 300, 5000)
    # metal: inharmonic decaying partials
    metal = np.zeros(n)
    for fr, amp, tau in ((523, .5, .35), (811, .4, .28), (1290, .35, .22), (1737, .25, .18), (2411, .2, .12), (3120, .15, .1)):
        metal += amp * np.sin(2 * math.pi * fr * (1 + 0.002 * rng.standard_normal()) * t) * exp_env(n, tau, 0.002)
    # glass tinkle: sparse short high pings
    glass = np.zeros(n)
    for _ in range(26):
        st = int((0.04 + rng.random() * 0.55) * SR); ln = int(0.08 * SR)
        fr = 3000 + rng.random() * 5000
        p = np.sin(2 * math.pi * fr * np.arange(ln) / SR) * exp_env(ln, 0.018, 0.0005) * (0.4 + 0.6 * rng.random())
        glass[st:st + ln] += p[:max(0, min(ln, n - st))]
    glass *= np.exp(-t / 0.4)
    out = 1.0 * norm(thump, 1) + 0.7 * norm(crunch, 1) + 0.28 * norm(metal, 1) + 0.16 * norm(glass, 1)
    out = reverb(out, 0.18, 1.0)[:n]
    return fade(norm(out, 0.92), 0.0005, 0.2)


def chord_tone(freqs, dur, tau, attack=0.005, shimmer=0.0, detune=0.003):
    n = int(dur * SR); t = np.arange(n) / SR
    out = np.zeros(n)
    for i, f in enumerate(freqs):
        for d in (-detune, 0, detune):
            out += np.sin(2 * math.pi * f * (1 + d) * t + rng.random() * 6) / (1 + i * 0.4)
    out *= exp_env(n, tau, attack)
    if shimmer:
        out *= 1 + shimmer * np.sin(2 * math.pi * 9 * t)
    return out


def ghost_on():
    dur = 0.95; n = int(dur * SR); t = np.arange(n) / SR
    # rising airy swell + upward glide chord (ice)
    f = 330 * (2 ** (t / dur * 1.0))
    ph = 2 * math.pi * np.cumsum(f) / SR
    glide = (np.sin(ph) + 0.5 * np.sin(ph * 1.5) + 0.35 * np.sin(ph * 2)) * env_adsr(n, 0.06, 0.3, 0.6, 0.45)
    air = sweep_bp(rng.standard_normal(n), 600, 6000, q=1.5) * env_adsr(n, 0.25, 0.2, 0.5, 0.45)
    bell = chord_tone([1318.5, 1975.5, 2637], dur, 0.35, 0.01) * (t > 0.18)
    out = 0.7 * norm(glide, 1) + 0.22 * norm(air, 1) + 0.3 * norm(bell, 1)
    return fade(norm(reverb(out, 0.3, 1.2)[:n]), 0.002, 0.08)


def ghost_loop(period_s=2.0):
    n = int(period_s * SR); t = np.arange(n) / SR
    out = np.zeros(n)
    for f, a in ((220, .5), (329.6, .35), (440, .3), (659.3, .18), (880, .1)):
        fr = round(f * period_s) / period_s           # whole cycles per period
        lfo = 1 + 0.25 * np.sin(2 * math.pi * t / period_s * (1 + (f > 400)))
        out += a * np.sin(2 * math.pi * fr * t) * lfo
        fr2 = (round(f * period_s) + 1) / period_s     # slow beating, still periodic
        out += a * 0.5 * np.sin(2 * math.pi * fr2 * t)
    breath = shape_periodic(periodic_noise(n), lambda f: np.exp(-((f - 2500) / 1500) ** 2))
    breath *= 0.6 + 0.4 * np.sin(2 * math.pi * 2 * t / period_s) ** 2
    out = norm(out, 1) + 0.25 * norm(breath, 1)
    return norm(out, 0.6)


def ghost_off():
    dur = 0.7; n = int(dur * SR); t = np.arange(n) / SR
    f = 880 * (0.5 ** (t / dur))
    ph = 2 * math.pi * np.cumsum(f) / SR
    tone = (np.sin(ph) + 0.4 * np.sin(1.5 * ph)) * env_adsr(n, 0.01, 0.2, 0.4, 0.45)
    air = sweep_bp(rng.standard_normal(n), 5000, 700, q=1.4) * env_adsr(n, 0.01, 0.15, 0.4, 0.5)
    out = 0.7 * norm(tone, 1) + 0.25 * norm(air, 1)
    return fade(norm(reverb(out, 0.25, 0.9)[:n]), 0.001, 0.1)


def ghost_charge():
    dur = 1.1; n = int(dur * SR); t = np.arange(n) / SR
    a = chord_tone([1046.5, 1568, 2093], dur, 0.28, 0.003)
    b = chord_tone([1318.5, 1975.5, 2637, 3136], dur, 0.42, 0.003)
    b = np.concatenate([np.zeros(int(0.09 * SR)), b])[:n]
    sparkle = hp(rng.standard_normal(n), 7000) * exp_env(n, 0.12, 0.002) * 0.15
    out = 0.5 * norm(a, 1) + 0.6 * norm(b, 1) + sparkle
    return fade(norm(reverb(out, 0.28, 1.3)[:n]), 0.0005, 0.15)


def energy_tick(step):
    dur = 0.28; n = int(dur * SR)
    base = [880, 987.8, 1174.7][step]
    out = chord_tone([base, base * 2], dur, 0.06, 0.002, detune=0.001)
    return fade(norm(out, 0.8), 0.0005, 0.04)


def ui_tap():
    dur = 0.09; n = int(dur * SR); t = np.arange(n) / SR
    click = np.sin(2 * math.pi * 1900 * t) * exp_env(n, 0.012, 0.0005)
    body = np.sin(2 * math.pi * 420 * t) * exp_env(n, 0.02, 0.001) * 0.5
    nz = bp(rng.standard_normal(n), 2000, 7000) * exp_env(n, 0.004, 0.0003) * 0.4
    return fade(norm(click + body + nz, 0.7), 0.0003, 0.02)


def ui_start():
    dur = 0.75; n = int(dur * SR); t = np.arange(n) / SR
    a = chord_tone([440, 659.3], dur, 0.14, 0.004)
    b = np.concatenate([np.zeros(int(0.08 * SR)), chord_tone([659.3, 880, 1318.5], dur, 0.3, 0.004)])[:n]
    sw = sweep_bp(rng.standard_normal(n), 500, 3500, q=1.3) * env_adsr(n, 0.12, 0.1, 0.3, 0.45) * 0.5
    out = 0.5 * norm(a, 1) + 0.6 * norm(b, 1) + 0.3 * norm(sw, 1)
    return fade(norm(reverb(out, 0.25, 1.0)[:n], 0.8), 0.0005, 0.1)


def game_over():
    dur = 2.2; n = int(dur * SR); t = np.arange(n) / SR
    notes = [(0.0, [220, 261.6, 329.6]), (0.32, [196, 233.1, 293.7]), (0.64, [174.6, 220, 261.6, 329.6])]
    out = np.zeros(n)
    for st, fr in notes:
        k = int(st * SR)
        seg = np.zeros(n - k)
        tt = np.arange(n - k) / SR
        for f in fr:
            for d in (-0.004, 0, 0.004):
                ph = 2 * math.pi * f * (1 + d) * tt
                seg += (np.sin(ph) + 0.3 * np.sin(2 * ph) + 0.15 * np.sin(3 * ph))
        e = exp_env(n - k, 0.5 if st < 0.6 else 0.9, 0.01)
        if st < 0.6: e *= np.where(tt < 0.36, 1, np.exp(-(tt - 0.36) / 0.05))
        out[k:] += seg * e
    out = lp(out, 1800)
    return fade(norm(reverb(out, 0.3, 1.6)[:n], 0.75), 0.002, 0.3)


# ------------------------------------------------------------------ music
NOTE = lambda m: 440 * 2 ** ((m - 69) / 12)


def music():
    """Original 32-second driving loop, 120 BPM, A minor: Am9 – Fmaj7 – C – G."""
    bpm = 120; beat = 60 / bpm; bar = 4 * beat; bars = 16
    P = int(bars * bar * SR)
    total = 2 * P + int(2 * SR)
    L = np.zeros(total); R = np.zeros(total)
    prog = [(57, [57, 60, 64, 67, 71]), (53, [53, 57, 60, 64]), (48, [55, 60, 64, 67]), (55, [55, 59, 62, 67])]

    def add(buf, start, sig):
        s = int(start * SR)
        e = min(total, s + len(sig))
        if s < total: buf[s:e] += sig[:e - s]

    def saw(f, dur, harm=10):
        n = int(dur * SR); t = np.arange(n) / SR; y = np.zeros(n)
        for h in range(1, harm + 1):
            if f * h > 9000: break
            y += np.sin(2 * math.pi * f * h * t) / h
        return y

    kick_n = int(0.4 * SR); tk = np.arange(kick_n) / SR
    kick = np.sin(2 * math.pi * np.cumsum(55 + 90 * np.exp(-tk / 0.03)) / SR) * exp_env(kick_n, 0.16, 0.001)
    hat_n = int(0.06 * SR)
    clap_n = int(0.25 * SR)
    pump = np.ones(total)
    for cyc in range(2):
        base = cyc * bars * bar
        for b in range(bars):
            root, chord = prog[b % 4]
            t0 = base + b * bar
            full = b >= 4
            # pad (detuned saws, soft attack, low-passed)
            for m in chord:
                for det, pan in ((-0.006, 0.2), (0.006, 0.8)):
                    s = saw(NOTE(m) * (1 + det), bar + 0.4, 6) * env_adsr(int((bar + 0.4) * SR), 0.35, 0.4, 0.7, 0.6)
                    s = lp(s, 1400 if full else 900) * 0.055
                    add(L, t0, s * (1 - pan)); add(R, t0, s * pan)
            # bass: eighth notes with octave pops
            if full or b >= 2:
                for i in range(8):
                    f = NOTE(root - 24 + (12 if i in (3, 7) else 0))
                    d = beat / 2 * 0.9
                    s = lp(saw(f, d, 8), 700) * exp_env(int(d * SR), 0.09, 0.003) * 0.32
                    add(L, t0 + i * beat / 2, s); add(R, t0 + i * beat / 2, s)
            # arp: sixteenths through the chord, plucked, with stereo echo
            arp = chord + [m + 12 for m in chord[:2]]
            for i in range(16):
                m = arp[(i * 3 + b) % len(arp)] + 12
                d = 0.22
                n = int(d * SR); tt = np.arange(n) / SR
                s = (np.sin(2 * math.pi * NOTE(m) * tt) + 0.3 * np.sin(4 * math.pi * NOTE(m) * tt)) * exp_env(n, 0.06, 0.002)
                g = 0.075 * (0.8 + 0.2 * (i % 4 == 0))
                st = t0 + i * beat / 4
                add(L, st, s * g * 0.8); add(R, st, s * g * 0.5)
                add(R, st + beat * 0.75, s * g * 0.35); add(L, st + beat * 1.5, s * g * 0.2)
            if full:
                for i in range(4):
                    st = t0 + i * beat
                    add(L, st, kick * 0.55); add(R, st, kick * 0.55)
                    a, b2 = int(st * SR), int((st + 0.25) * SR)
                    if b2 < total: pump[a:b2] = np.minimum(pump[a:b2], 0.55 + 0.45 * np.linspace(0, 1, b2 - a) ** 0.7)
                    hat = hp(rng.standard_normal(hat_n), 7000) * exp_env(hat_n, 0.015, 0.0005) * 0.12
                    add(L, st + beat / 2, hat * 0.7); add(R, st + beat / 2, hat)
                    if i in (1, 3):
                        cl = bp(rng.standard_normal(clap_n), 900, 3500) * exp_env(clap_n, 0.05, 0.001) * 0.18
                        add(L, st, cl); add(R, st, cl * 0.9)
    # sidechain feel on pads/bass via pump (applied to the whole mix gently)
    L *= 0.8 + 0.2 * pump; R *= 0.8 + 0.2 * pump
    Lr = reverb(L, 0.2, 1.8)[:total]; Rr = reverb(R, 0.2, 1.9)[:total]
    pad = int(0.35 * SR)
    seg = slice(P - pad, 2 * P + pad)      # steady-state second cycle (+ padding)
    st = np.stack([Lr[seg], Rr[seg]], axis=1)
    st = norm(st, 0.72)
    return st, (pad / SR, (pad + P) / SR)


# ------------------------------------------------------------------ main
def main():
    meta = {}
    P = 2.0
    lo = engine_layer(42, P, False); hi = engine_layer(84, P, True)
    x, lp_ = looped(lo); meta['engineLow'] = write('engine-low', x, '96k', loop=lp_)
    x, lp_ = looped(hi); meta['engineHigh'] = write('engine-high', x, '96k', loop=lp_)
    x, lp_ = looped(wind_loop(4.0)); meta['wind'] = write('wind', x, '64k', loop=lp_)
    for i, (f0, f1, rise) in enumerate(((2600, 500, 0.22), (2300, 450, 0.26), (2900, 600, 0.2))):
        meta[f'pass{i + 1}'] = write(f'pass-{i + 1}', fade(norm(whoosh(0.62, f0, f1, rise), 0.8), 0.003, 0.05))
    meta['near1'] = write('near-1', near_miss(0)); meta['near2'] = write('near-2', near_miss(1))
    meta['crash'] = write('crash', crash(), '128k')
    meta['ghostOn'] = write('ghost-on', ghost_on())
    x, lp_ = looped(ghost_loop()); meta['ghostLoop'] = write('ghost-loop', x, '96k', loop=lp_)
    meta['ghostOff'] = write('ghost-off', ghost_off())
    meta['ghostCharge'] = write('ghost-charge', ghost_charge())
    for i in range(3): meta[f'energy{i + 1}'] = write(f'energy-{i + 1}', energy_tick(i), '64k')
    meta['uiTap'] = write('ui-tap', ui_tap(), '64k')
    meta['uiStart'] = write('ui-start', ui_start())
    meta['gameOver'] = write('game-over', game_over())
    m, lp_ = music(); meta['music'] = write('music', m, '128k', channels=2, loop=lp_)
    write('silence', np.zeros(SR), '32k')  # iOS 16 and older: silent <audio> loop (not in audio.json)
    json.dump(dict(_='Generated by tools/gen-audio.py — original synthesised sounds.', sounds=meta),
              open(os.path.join(OUT, 'audio.json'), 'w'), indent=1)
    total = sum(os.path.getsize(os.path.join(OUT, v['file'])) for v in meta.values())
    for k, v in meta.items(): print(f'{k:12s} {v}')
    print(f'total {total / 1024:.0f} KB')


if __name__ == '__main__':
    main()
