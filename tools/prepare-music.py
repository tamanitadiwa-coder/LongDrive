#!/usr/bin/env python3
"""Prepare LongDrive's in-game soundtrack copies from the owner's recordings.

The originals are only READ. They are never renamed, moved or overwritten.
Each game copy is: trimmed to the song itself (no screen-recording artefacts),
given a short fade where the recording cut the song off at full level,
loudness-normalised (two-pass EBU R128 to -16 LUFS, true peak <= -2.5 dBTP before encoding, so the AAC file stays under -1 dBTP)
and encoded as AAC-LC 160 kbps .m4a with the index at the front so it can
stream before it has fully downloaded.

Usage:
  python3 tools/prepare-music.py AFTER_DARK.mov GHOST_MODE.mp4 LONG_DRIVE.mp4

Source analysis (December 2026, see AUDIO_CREDITS.txt):
  * After Dark  - 185.7 s recording; song starts quietly at 0 s and the
    recording stops while the song is still at full level, so it gets a
    2.5 s fade-out.
  * Ghost Mode  - 270.2 s recording that holds the song twice: the first play
    is cut off at 132.2 s and the song restarts at 132.3 s (waveform
    cross-correlation 0.999). The second play is complete and ends in its
    own natural fade, so only 132.3 s -> end is used.
  * Long Drive  - 162.4 s recording; ends in a quiet outro that is cut about
    a second early, so it gets a 1.5 s fade-out.
"""
import json
import os
import subprocess
import sys

TARGET_LUFS = -16.0
TRUE_PEAK = -2.5
LRA = 11.0
BITRATE = '160k'

# id: (source index, start s, end s or None, fade-in s, fade-out s)
PLAN = {
    'after-dark': (0, 0.0, None, 0.25, 2.5),
    'ghost-mode': (1, 132.30, None, 0.05, 0.0),
    'long-drive': (2, 0.0, None, 0.15, 1.5),
}


def probe_duration(path):
    out = subprocess.run(['ffprobe', '-v', 'quiet', '-print_format', 'json',
                          '-show_format', path], capture_output=True, check=True).stdout
    return float(json.loads(out)['format']['duration'])


def main():
    if len(sys.argv) != 4:
        print(__doc__)
        sys.exit(2)
    sources = sys.argv[1:4]
    out_dir = os.path.join(os.path.dirname(__file__), '..', 'assets', 'music')
    os.makedirs(out_dir, exist_ok=True)
    for tid, (si, start, end, fin, fout) in PLAN.items():
        src = os.path.abspath(sources[si])
        dur = (end if end is not None else probe_duration(src)) - start
        trim = ['-ss', f'{start:.3f}', '-t', f'{dur:.3f}', '-i', src]
        fades = f'afade=t=in:st=0:d={fin}'
        if fout > 0:
            fades += f',afade=t=out:st={dur - fout:.3f}:d={fout}'
        # pass 1: measure
        meas = subprocess.run(
            ['ffmpeg', '-hide_banner', '-nostats', '-vn', *trim, '-af',
             f'{fades},loudnorm=I={TARGET_LUFS}:TP={TRUE_PEAK}:LRA={LRA}:print_format=json',
             '-f', 'null', '-'], capture_output=True, text=True, check=True).stderr
        js = json.loads(meas[meas.rindex('{'):meas.rindex('}') + 1])
        ln = (f'loudnorm=I={TARGET_LUFS}:TP={TRUE_PEAK}:LRA={LRA}'
              f":measured_I={js['input_i']}:measured_TP={js['input_tp']}"
              f":measured_LRA={js['input_lra']}:measured_thresh={js['input_thresh']}"
              f":offset={js['target_offset']}:linear=true")
        dst = os.path.join(out_dir, f'{tid}.m4a')
        subprocess.run(
            ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-vn', *trim,
             '-af', f'{fades},{ln},aresample=44100', '-ac', '2',
             '-c:a', 'aac', '-b:a', BITRATE, '-movflags', '+faststart',
             '-map_metadata', '-1', dst], check=True)
        print(f'{tid}: {dur:.2f} s from {os.path.basename(src)} -> {dst} '
              f'({os.path.getsize(dst) / 1e6:.2f} MB, in {js["input_i"]} LUFS)')


if __name__ == '__main__':
    main()
