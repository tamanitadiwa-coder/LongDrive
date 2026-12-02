#!/usr/bin/env python3
"""Build LongDrive's real-car sounds from the owner's Pixabay recordings.

Like tools/build-sfx.py, nothing here synthesises sound: every file is an
EDIT of a real recording (cut, loop seam crossfade, high-pass, fade,
level-match, mono, MP3). The original downloads are NOT kept in the repo
(the Pixabay Content License does not allow redistributing them on their
own); only these edited game clips are. Credits: AUDIO_CREDITS.txt.

Usage:  python3 tools/build-pixabay-sfx.py /folder/with/the/pixabay/files
Files are matched by the Pixabay id at the end of their names, so a
prefix added by a download tool or upload does not matter.

Results are merged into assets/audio/audio.json; Kenney sounds are untouched.
"""
import importlib.util
import json
import os
import subprocess
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('sfx', os.path.join(HERE, 'build-sfx.py'))
sfx = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sfx)
SR, OUT = sfx.SR, sfx.OUT

LICENCE = 'Pixabay Content License (pixabay.com/service/license-summary)'

# Pixabay id → (creator, title, page)
SOURCES = {
    '339224': ('jadeallencook', 'Interior Car on Highway with High RPM Engine and Road Noise',
               'https://pixabay.com/sound-effects/interior-car-on-highway-with-high-rpm-engine-and-road-noise-339224/'),
    '349362': ('u_8ghm3vrcsw', 'NASCAR driving at fast speed',
               'https://pixabay.com/sound-effects/nascar-driving-at-fast-speed-349362/'),
    '376881': ('dragon-studio', 'Car Engine Roaring',
               'https://pixabay.com/sound-effects/car-engine-roaring-376881/'),
    '559148': ('flutie8211', 'Muscle car driving left to right',
               'https://pixabay.com/sound-effects/muscle-car-driving-left-to-right-559148/'),
    '487856': ('universfield', 'Swoosh 028',
               'https://pixabay.com/sound-effects/swoosh-028-487856/'),
    '394903': ('u_mgq59j5ayf', 'Sound effect car crash',
               'https://pixabay.com/sound-effects/sound-effect-car-crash-394903/'),
    '143022': ('universfield', 'Level Complete',
               'https://pixabay.com/sound-effects/level-complete-143022/'),
}

# name: (source id, out file, channel, level target dBFS, edit, extra ffmpeg filter)
#   edits as in build-sfx.py, plus ('head', length_s, fade_out_s)
SOUNDS = {
    # cabin engine at a steady cruise (24.5–28 s: pitch and level steadiest)
    'engineLow': ('339224', 'engine-low.mp3', 'engine', -12.5, ('loop', 24.5, 3.5, 0.5), None),
    # bright race engine flat out (151.5–154.5 s: one steady stretch of the lap)
    'engineHigh': ('349362', 'engine-high.mp3', 'engine', -14, ('loop', 151.5, 3.0, 0.5), None),
    # road / wind bed: the cabin recording with the engine filtered away
    'wind': ('339224', 'wind.mp3', 'road', -16, ('loop', 31.0, 4.0, 0.6), 'highpass=f=1400:poles=2,highpass=f=1400:poles=2'),
    # start of a run: one real rev, cut before its long tail
    'engineStart': ('376881', 'engine-start.mp3', 'engine', -11, ('head', 2.6, 0.9), None),
    'near': ('487856', 'near.mp3', 'fx', -12, None, None),
    'pass': ('559148', 'pass.mp3', 'road', -12, ('window', 'peak', 0.9), None),
    'crashCar': ('394903', 'crash-car.mp3', 'fx', -8, None, None),
    'record': ('143022', 'record.mp3', 'ui', -15, None, None),
}


def find(folder, pid):
    for f in sorted(os.listdir(folder)):
        if f.endswith('.mp3') and f'-{pid}.' in f:
            return os.path.join(folder, f)
    raise SystemExit(f'No file for Pixabay id {pid} in {folder}')


def load(path, af=None):
    cmd = ['ffmpeg', '-v', 'error', '-i', path]
    if af:
        cmd += ['-af', af]
    b = subprocess.run(cmd + ['-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(b, np.float32).astype(np.float64)


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(2)
    folder = sys.argv[1]
    path = os.path.join(OUT, 'audio.json')
    manifest = json.load(open(path))
    sounds = manifest['sounds']
    for name, (pid, out_file, channel, target, edit, af) in SOUNDS.items():
        creator, title, page = SOURCES[pid]
        x = load(find(folder, pid), af)
        loop = None
        if edit and edit[0] == 'head':
            x = sfx.trim_silence(x)[: int(edit[1] * SR)]
            x = sfx.fade(x, 0.004, edit[2])
        else:
            x, loop = sfx.edit_sound(x, edit)
        x = sfx.level(x, target)
        pcm = (np.clip(x, -1, 1) * 32767).astype('<i2').tobytes()
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', '-',
                        '-c:a', 'libmp3lame', '-q:a', '4', os.path.join(OUT, out_file)], input=pcm, check=True)
        m = {'file': out_file, 'sec': round(len(x) / SR, 3), 'channel': channel,
             'source': f'{creator} · "{title}" (Pixabay {pid}) · {LICENCE} · {page}'}
        if edit:
            m['edit'] = edit[0]
        if af:
            m['filter'] = 'high-pass'
        if loop:
            m['loopStart'], m['loopEnd'] = round(loop[0], 4), round(loop[1], 4)
        # a single real recording replaces a group of variations
        for k in [k for k in sounds if k != name and sounds[k].get('group') == name]:
            del sounds[k]
        sounds[name] = m
    keep = {m['file'] for m in sounds.values()} | {'silence.mp3', 'audio.json'}
    for f in os.listdir(OUT):
        if f.endswith('.mp3') and f not in keep:
            os.remove(os.path.join(OUT, f))
    manifest['_'] = ('LongDrive sound manifest. Built by tools/build-sfx.py (Kenney, CC0) and '
                     'tools/build-pixabay-sfx.py (real car recordings, Pixabay licence); credits in '
                     'AUDIO_CREDITS.txt. "group" = variations picked at random.')
    json.dump(manifest, open(path, 'w'), indent=1)
    print(f'{len(SOUNDS)} Pixabay sounds written; {len(sounds)} sounds in audio.json')


if __name__ == '__main__':
    main()
