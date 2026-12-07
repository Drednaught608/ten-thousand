#!/usr/bin/env python3
"""
Build Ten Thousand's sound effects into ../sounds as MP3 files.

The dice sounds are real recordings from two CC0 (public domain) packs:
  * "SFX Pack - Rolling Dice" by Halfwits & Failed Crits
      https://halfwitsfailedcrits.itch.io/sfx-pack-rolling-dice
  * "Casino Audio" by Kenney
      https://kenney.nl/assets/casino-audio
The bust and all-pointers sounds are synthesized here.

Usage (download the two zips first; they are not kept in the repo):
    python tools/build-sounds.py "SFX Pack - Rolling Dice.zip" kenney_casino-audio.zip
    python tools/build-sounds.py --synth-only    # just bust.mp3 and pointers.mp3, no zips needed
    python tools/build-sounds.py --bundle        # only rebuild sounds.js from the MP3s

Needs ffmpeg on PATH (except --bundle). Otherwise standard library only.

What it makes:
  roll-1.mp3 ... roll-6.mp3  a real throw of that many six-sided dice. Each clip is
                             trimmed so a short hand rattle leads in and the first
                             hit on the table lands LEAD seconds in, when the dice
                             touch down in the on-screen animation.
  pass.mp3                   dice scooped up off the table, with the top end eased.
  bust.mp3                   a short, dull "thunk-bwomp".
  pointers.mp3               a bright half-second chime for "All pointers!".
  sounds.js                  every MP3 above as base64 text, which js/sound.js plays
                             through Web Audio. Run --bundle after replacing an MP3
                             with your own recording.
"""
import base64
import math
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import wave
import zipfile

SR = 44100
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT = os.path.join(ROOT, 'sounds')

LEAD = 0.40          # seconds from the click to the first impact (matches js/dice.js)
WIN = 0.010          # analysis window
MP3 = ['-c:a', 'libmp3lame', '-q:a', '3', '-ar', str(SR)]


def run(args):
    subprocess.run(['ffmpeg', '-v', 'error', '-y'] + args, check=True)


def decode_mono(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    return struct.unpack('<%df' % (len(raw) // 4), raw)


def envelope(samples):
    w = int(SR * WIN)
    out = []
    for i in range(0, len(samples), w):
        seg = samples[i:i + w]
        out.append(math.sqrt(sum(x * x for x in seg) / len(seg)))
    return out


def db(x):
    return 20 * math.log10(max(x, 1e-9))


def analyse(path):
    """Find the throw's first hard impact, where the sound ends, and its loudness."""
    s = decode_mono(path)
    env = envelope(s)
    top = max(env)
    # The hand rattle before a throw has loud single clicks, but the dice hitting the
    # table is the first *sustained* loud stretch. Find that on a 60 ms moving average,
    # then step back to where its attack begins.
    k = 6
    smooth = [sum(env[i:i + k]) / len(env[i:i + k]) for i in range(len(env))]
    s_top = max(smooth)
    i = next(i for i, v in enumerate(smooth) if v >= s_top * 0.45)
    j = next((j for j in range(i, min(len(env), i + k)) if env[j] >= top * 0.25), i)
    while j > 0 and i - j < 8 and env[j - 1] >= top * 0.12:
        j -= 1
    onset = j * WIN
    last = max(i for i, v in enumerate(env) if db(v) > db(top) - 42)
    end = min(len(s) / SR, (last + 1) * WIN + 0.06)
    a, b = int(onset * SR), int(min(end, onset + 0.7) * SR)
    rms = math.sqrt(sum(x * x for x in s[a:b]) / max(1, b - a))
    peak = max(abs(x) for x in s)
    return onset, end, rms, peak


def build_roll(src, n, dst):
    onset, end, rms, peak = analyse(src)
    start = max(0.0, onset - LEAD)
    pad = max(0.0, LEAD - onset)
    length = end - start
    # More dice should sound a little bigger, but every clip sits in the same range.
    target = -21.0 + 0.6 * n
    gain = min(target - db(rms), -1.5 - db(peak))
    filters = [
        'afade=t=in:d=0.04',
        'afade=t=out:st=%.3f:d=0.10' % max(0.0, length - 0.10),
        'adelay=%d:all=1' % round(pad * 1000),
        'volume=%.2fdB' % gain,
    ]
    run(['-ss', '%.3f' % start, '-t', '%.3f' % length, '-i', src, '-af', ','.join(filters)] + MP3 + [dst])
    print('roll-%d: impact at %.2fs in source, start %.2fs, pad %.2fs, length %.2fs, gain %+.1f dB'
          % (n, onset, start, pad, length + pad, gain))


def build_pass(grab, dst):
    # The dice being scooped up off the table, played in full (about 0.7 s) so it ends
    # naturally. Only the very top end is eased (-5 dB above 5 kHz) to take a little
    # edge off the clicks; no low-pass, which made it sound dull and low.
    length = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration',
                                   '-of', 'csv=p=0', grab], capture_output=True, check=True, text=True).stdout)
    filters = [
        'highshelf=f=5000:g=-5',
        'afade=t=in:d=0.01',
        'afade=t=out:st=%.3f:d=0.08' % (length - 0.08),
    ]
    tmp = os.path.join(tempfile.mkdtemp(), 'pass.wav')
    run(['-i', grab, '-af', ','.join(filters), tmp])
    s = decode_mono(tmp)
    rms = math.sqrt(sum(x * x for x in s) / len(s))
    peak = max(abs(x) for x in s)
    gain = min(-24.0 - db(rms), -3.0 - db(peak))
    run(['-i', tmp, '-af', 'volume=%.2fdB' % gain] + MP3 + [dst])
    shutil.rmtree(os.path.dirname(tmp), ignore_errors=True)
    print('pass: %.2fs dice grab, top end eased, gain %+.1f dB' % (length, gain))


def build_bust(dst):
    """About a third of a second: a dull thunk with a quick downward 'bwomp'."""
    n = int(SR * 0.34)
    out = [0.0] * n
    phase = 0.0
    lp = 0.0
    seed = 12345
    for i in range(n):
        t = i / SR
        # thunk: low sine knock plus a burst of low-passed noise
        seed = (seed * 1103515245 + 12345) & 0x7fffffff
        lp += 0.06 * ((seed / 0x3fffffff - 1.0) - lp)
        thunk = 0.9 * math.sin(2 * math.pi * 92 * t) * math.exp(-t / 0.035) + 2.5 * lp * math.exp(-t / 0.012)
        # bwomp: a muted brassy note falling an octave fast
        f = 233.0 * (0.5 ** min(1.0, t / 0.26))
        phase += 2 * math.pi * f / SR
        env = min(1.0, t / 0.012) * math.exp(-t / 0.13)
        tone = sum(math.sin(k * phase) / k * math.exp(-(k - 1) * 0.55) for k in range(1, 8))
        out[i] = 0.55 * thunk + 0.5 * tone * env
    write_mp3(out, dst, 0.6, fade=0.04)
    print('bust: %.2fs synthesized' % (n / SR))


def build_pointers(dst):
    """A quick, bright rising arpeggio (C6 E6 G6 C7) with a glockenspiel-like bell tone."""
    notes = [(0.00, 1046.5), (0.065, 1318.5), (0.13, 1568.0), (0.195, 2093.0)]
    # Bell partials: (frequency ratio, relative level, decay seconds)
    partials = [(1.0, 1.0, 0.30), (2.0, 0.25, 0.12), (2.76, 0.35, 0.08), (5.4, 0.12, 0.03)]
    n = int(SR * 0.55)
    out = [0.0] * n
    for k, (start, f0) in enumerate(notes):
        i0 = int(start * SR)
        last = k == len(notes) - 1
        level = 0.8 if not last else 1.0
        for ratio, amp, decay in partials:
            decay = decay * (1.6 if last else 1.0)       # let the top note ring a little longer
            for detune in (1.0, 1.0035):                 # a slightly detuned twin adds shimmer
                w = 2 * math.pi * f0 * ratio * detune / SR
                for i in range(i0, n):
                    t = (i - i0) / SR
                    env = min(1.0, t / 0.003) * math.exp(-t / decay)
                    if env < 1e-4 and t > 0.01:
                        break
                    out[i] += 0.5 * level * amp * env * math.sin(w * (i - i0))
    write_mp3(out, dst, 0.55, fade=0.05)
    print('pointers: %.2fs synthesized' % (n / SR))


def write_mp3(samples, dst, peak_level, fade):
    out = list(samples)
    f = int(SR * fade)
    for i in range(f):
        out[-1 - i] *= i / f
    peak = max(abs(x) for x in out) or 1.0
    tmp = os.path.join(tempfile.mkdtemp(), 'synth.wav')
    with wave.open(tmp, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(b''.join(struct.pack('<h', int(x / peak * peak_level * 32767)) for x in out))
    run(['-i', tmp, '-ac', '2'] + MP3 + [dst])
    shutil.rmtree(os.path.dirname(tmp), ignore_errors=True)


BUNDLE_NAMES = ['roll-%d' % n for n in range(1, 7)] + ['pass', 'bust', 'pointers']


def write_bundle():
    """Pack the MP3s into sounds/sounds.js, a classic script that also loads from file://."""
    lines = []
    for name in BUNDLE_NAMES:
        with open(os.path.join(OUT, name + '.mp3'), 'rb') as f:
            lines.append("    '%s': '%s'" % (name, base64.b64encode(f.read()).decode('ascii')))
    text = ('/* Generated by tools/build-sounds.py from the MP3 files in this folder. Do not edit. */\n'
            '(function (TenK) {\n  TenK.SoundData = {\n' + ',\n'.join(lines) +
            '\n  };\n})(window.TenK = window.TenK || {});\n')
    with open(os.path.join(OUT, 'sounds.js'), 'w', encoding='ascii', newline='\n') as f:
        f.write(text)
    print('sounds.js: %d sounds, %d KB' % (len(lines), os.path.getsize(os.path.join(OUT, 'sounds.js')) // 1024))


def extract(zip_path, members, dest):
    with zipfile.ZipFile(zip_path) as z:
        names = set(z.namelist())
        for m in members:
            if m not in names:
                sys.exit('%s is missing %r. Is it the right zip?' % (zip_path, m))
            target = os.path.join(dest, os.path.basename(m))
            with z.open(m) as src, open(target, 'wb') as f:
                shutil.copyfileobj(src, f)


def main(argv):
    os.makedirs(OUT, exist_ok=True)
    if argv == ['--bundle']:
        write_bundle()
        return
    if argv in (['--synth-only'], ['--bust-only']):
        build_bust(os.path.join(OUT, 'bust.mp3'))
        build_pointers(os.path.join(OUT, 'pointers.mp3'))
        write_bundle()
        return
    if len(argv) != 2:
        sys.exit(__doc__)
    rolling_zip, kenney_zip = argv
    work = tempfile.mkdtemp(prefix='tenk-sounds-')
    try:
        rolls = ['d6/Roll %dd6.wav' % n for n in range(1, 7)]
        extract(rolling_zip, rolls, work)
        extract(kenney_zip, ['Audio/dice-grab-1.ogg'], work)
        for n in range(1, 7):
            build_roll(os.path.join(work, 'Roll %dd6.wav' % n), n, os.path.join(OUT, 'roll-%d.mp3' % n))
        build_pass(os.path.join(work, 'dice-grab-1.ogg'), os.path.join(OUT, 'pass.mp3'))
        build_bust(os.path.join(OUT, 'bust.mp3'))
        build_pointers(os.path.join(OUT, 'pointers.mp3'))
        write_bundle()
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == '__main__':
    main(sys.argv[1:])
