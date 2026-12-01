#!/usr/bin/env python3
"""Build LongDrive's sound effects from licensed source recordings.

Nothing here synthesises sound. Every effect is an EDIT of a CC0 source file
(trim, fade, level-match, mono, MP3 encode; the Ghost "end" is a source played
backwards; the Ghost hum loop crossfades the source's own tail into its head).
Sources (see AUDIO_CREDITS.txt for creator, URL and licence):

  Kenney "Interface Sounds" 1.0   github.com/Calinou/kenney-interface-sounds
  Kenney "UI Audio"               github.com/Calinou/kenney-ui-audio
  Kenney "Impact Sounds"          github.com/Boyquotes/kenney-impact-sounds-for-godot
  Kenney "Sci-Fi Sounds"          github.com/Boyquotes/kenney-sci-fi-sounds-for-godot

Usage:  python3 tools/build-sfx.py /path/to/cloned/packs
(the folder holding the four clones, named as in the repo names above)

The engine and wind loops are NOT built here: no real car-engine or wind
recording with a verified commercial licence could be downloaded in this
environment. The previous loops stay in place (marked "placeholder" in
audio.json) until real recordings are supplied — see AUDIO_CREDITS.txt.
"""
import json
import os
import subprocess
import sys

import numpy as np

SR = 44100
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'audio')

PACKS = {
    'iface': ('kenney-interface-sounds/addons/kenney_interface_sounds', 'Kenney — Interface Sounds 1.0',
              'https://github.com/Calinou/kenney-interface-sounds', 'https://kenney.nl/assets/interface-sounds'),
    'ui': ('kenney-ui-audio/addons/kenney_ui_audio', 'Kenney — UI Audio',
           'https://github.com/Calinou/kenney-ui-audio', 'https://kenney.nl/assets/ui-audio'),
    'impact': ('kenney-impact-sounds-for-godot/addons/kenney impact sounds', 'Kenney — Impact Sounds',
               'https://github.com/Boyquotes/kenney-impact-sounds-for-godot', 'https://kenney.nl/assets/impact-sounds'),
    'scifi': ('kenney-sci-fi-sounds-for-godot/addons/kenney sci-fi sounds', 'Kenney — Sci-Fi Sounds',
              'https://github.com/Boyquotes/kenney-sci-fi-sounds-for-godot', 'https://kenney.nl/assets/sci-fi-sounds'),
}

# name: (pack, source file, channel, level target, edit)
#   level target: RMS of the loudest 50 ms, dBFS (peaks are capped at -1 dBFS)
#   edit: None | ('window', centre_s or 'peak', length_s) | 'reverse' | ('loop', start_s, length_s, xfade_s)
SOUNDS = {}


def add(group, pack, files, channel, level, edit=None):
    for i, f in enumerate(files, 1):
        SOUNDS[f'{group}{i}' if len(files) > 1 else group] = (pack, f, channel, level, edit, group)


# --- menus & progression (channel "ui")
add('uiNav', 'ui', ['rollover2.wav', 'rollover3.wav', 'rollover4.wav'], 'ui', -16)
add('uiSelect', 'iface', ['select_001.wav', 'select_002.wav', 'select_007.wav'], 'ui', -14)
add('uiBack', 'iface', ['back_001.wav', 'back_002.wav', 'back_003.wav'], 'ui', -15)
add('uiToggle', 'iface', ['toggle_001.wav', 'toggle_002.wav'], 'ui', -15)
add('uiOpen', 'iface', ['open_002.wav'], 'ui', -16)
add('uiClose', 'iface', ['close_002.wav'], 'ui', -16)
add('uiPause', 'iface', ['close_003.wav'], 'ui', -15)
add('uiResume', 'iface', ['open_003.wav'], 'ui', -15)
add('uiStart', 'iface', ['confirmation_001.wav'], 'ui', -13)
add('uiSkip', 'ui', ['switch7.wav'], 'ui', -15)
add('unlock', 'iface', ['maximize_005.wav'], 'ui', -12)
add('record', 'iface', ['confirmation_004.wav'], 'ui', -12)
add('gameOver', 'iface', ['minimize_005.wav'], 'ui', -13)

# --- driving events (channel "fx": special effects)
add('near', 'scifi', ['thruster_fire_000.ogg', 'thruster_fire_001.ogg', 'thruster_fire_002.ogg', 'thruster_fire_003.ogg'],
    'fx', -11, ('window', 'peak', 0.62))
add('crashBody', 'impact', [f'impact_punch_heavy_00{i}.ogg' for i in range(5)], 'fx', -9)
add('crashMetal', 'impact', [f'impact_metal_heavy_00{i}.ogg' for i in range(5)], 'fx', -10)
add('crashPlate', 'impact', [f'impact_plate_heavy_00{i}.ogg' for i in range(5)], 'fx', -12)
add('crashGlass', 'impact', [f'impact_glass_heavy_00{i}.ogg' for i in range(5)], 'fx', -13)
# --- Ghost (channel "fx")
add('ghostOn', 'scifi', ['force_field_000.ogg', 'force_field_002.ogg', 'force_field_004.ogg'], 'fx', -10)
add('ghostRelease', 'scifi', ['low_frequency_explosion_001.ogg'], 'fx', -12)
add('ghostOff', 'scifi', ['force_field_001.ogg', 'force_field_003.ogg'], 'fx', -12, 'reverse')
add('ghostLoop', 'scifi', ['space_engine_low_001.ogg'], 'fx', -16, ('loop', 0.6, 3.0, 0.5))
add('ghostCharge', 'iface', ['maximize_004.wav'], 'fx', -13)
add('ghostFull', 'iface', ['confirmation_002.wav'], 'fx', -14)
add('energy', 'iface', ['pluck_001.wav', 'pluck_002.wav'], 'fx', -15)
# --- road (channel "road")
add('pass', 'scifi', ['thruster_fire_004.ogg', 'thruster_fire_001.ogg', 'thruster_fire_003.ogg'], 'road', -13,
    ('window', 'peak', 0.5))
add('lane', 'impact', [f'impact_soft_medium_00{i}.ogg' for i in range(5)], 'road', -14)


def load(path):
    b = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                       capture_output=True, check=True).stdout
    return np.frombuffer(b, np.float32).astype(np.float64)


def env_db(x, win=0.05):
    n = max(1, int(SR * win))
    e = np.sqrt(np.convolve(x * x, np.ones(n) / n, 'same'))
    return e


def fade(x, fin, fout):
    x = x.copy()
    a, b = int(SR * fin), int(SR * fout)
    if a:
        x[:a] *= np.linspace(0, 1, a) ** 2
    if b:
        x[-b:] *= np.linspace(1, 0, b) ** 2
    return x


def trim_silence(x, thresh_db=-55):
    e = env_db(x, 0.005)
    th = 10 ** (thresh_db / 20)
    idx = np.where(e > th)[0]
    if not len(idx):
        return x
    return x[max(0, idx[0] - int(SR * 0.002)): min(len(x), idx[-1] + int(SR * 0.01))]


def edit_sound(x, edit):
    loop = None
    if edit is None:
        x = fade(trim_silence(x), 0.002, 0.012)
    elif edit == 'reverse':
        x = fade(trim_silence(x[::-1].copy()), 0.01, 0.02)
    elif edit[0] == 'window':
        _, centre, length = edit
        c = int(np.argmax(env_db(x))) if centre == 'peak' else int(centre * SR)
        n = int(length * SR)
        s = max(0, c - int(n * 0.55))
        x = x[s:s + n]
        # rises in, falls away: a pass-by envelope cut from the recording
        x = fade(x, length * 0.45, length * 0.5)
    elif edit[0] == 'loop':
        _, start, length, xf = edit
        s, n, f = int(start * SR), int(length * SR), int(xf * SR)
        body = x[s:s + n].copy()
        tail = x[s + n:s + n + f]
        w = np.sin(np.linspace(0, np.pi / 2, f)) ** 2
        body[:f] = body[:f] * w + tail * (1 - w)   # equal-power-ish seam
        pad = int(0.35 * SR)
        loop = (pad / SR, (pad + n) / SR)
        x = np.concatenate([body[-pad:], body, body[:pad]])
    return x, loop


def level(x, target_db):
    pk_rms = env_db(x).max()
    g = 10 ** (target_db / 20) / max(pk_rms, 1e-9)
    peak = np.abs(x).max() * g
    if peak > 10 ** (-1 / 20):
        g *= 10 ** (-1 / 20) / peak
    return x * g


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(2)
    root = sys.argv[1]
    manifest_path = os.path.join(OUT, 'audio.json')
    old = json.load(open(manifest_path))['sounds'] if os.path.exists(manifest_path) else {}
    sounds = {}
    # keep the placeholders that have no real replacement yet
    for k in ('engineLow', 'engineHigh', 'wind'):
        if k in old:
            sounds[k] = {**{kk: vv for kk, vv in old[k].items() if kk != 'source'}, 'channel': 'engine' if k != 'wind' else 'road',
                         'source': 'PLACEHOLDER: synthesised in an earlier stage (tools/gen-audio.py). Replace with a real recording — see AUDIO_CREDITS.txt'}
    built = set()
    for name, (pack, fname, channel, target, edit, group) in SOUNDS.items():
        folder, title, repo, home = PACKS[pack]
        src = os.path.join(root, folder, fname)
        x, loop = edit_sound(load(src), edit)
        x = level(x, target)
        out_name = name.replace('ui', 'ui-', 1) if name.startswith('ui') else name
        out_file = ''.join('-' + c.lower() if c.isupper() else c for c in out_name).strip('-').replace('--', '-') + '.mp3'
        pcm = (np.clip(x, -1, 1) * 32767).astype('<i2').tobytes()
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', '-',
                        '-c:a', 'libmp3lame', '-q:a', '4', os.path.join(OUT, out_file)], input=pcm, check=True)
        built.add(out_file)
        m = {'file': out_file, 'sec': round(len(x) / SR, 3), 'channel': channel, 'group': group,
             'source': f'{title} · {fname} · CC0 1.0 · {repo} (original: {home})'}
        if edit:
            m['edit'] = edit if isinstance(edit, str) else edit[0]
        if loop:
            m['loopStart'], m['loopEnd'] = round(loop[0], 4), round(loop[1], 4)
        sounds[name] = m
    keep = {m['file'] for m in sounds.values()} | {'silence.mp3', 'audio.json'}
    for f in os.listdir(OUT):
        if f.endswith('.mp3') and f not in keep:
            os.remove(os.path.join(OUT, f))  # retire superseded synthesised effects
    json.dump({'_': 'LongDrive sound manifest. Built by tools/build-sfx.py from CC0 recordings; '
                    'credits in AUDIO_CREDITS.txt. "group" = variations picked at random.',
               'sounds': sounds}, open(manifest_path, 'w'), indent=1)
    print(f'{len(built)} effect files written; {len(sounds)} sounds in audio.json')


if __name__ == '__main__':
    main()
