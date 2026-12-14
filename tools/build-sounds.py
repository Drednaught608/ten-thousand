#!/usr/bin/env python3
"""
Build Ten Thousand's sound effects into ../sounds as MP3 files.

The dice sounds are real recordings from two CC0 (public domain) packs:
  * "SFX Pack - Rolling Dice" by Halfwits & Failed Crits
      https://halfwitsfailedcrits.itch.io/sfx-pack-rolling-dice
  * "Casino Audio" by Kenney
      https://kenney.nl/assets/casino-audio
The bust sound and the chimes and jingles for scoring rolls are synthesized here.

Usage (download the two zips first; they are not kept in the repo):
    python tools/build-sounds.py "SFX Pack - Rolling Dice.zip" kenney_casino-audio.zip
    python tools/build-sounds.py --synth-only    # just the synthesized sounds, no zips needed
    python tools/build-sounds.py --synth-only straight six-kind    # or only some of them
    python tools/build-sounds.py --bundle        # only rebuild sounds.js from the MP3s
    python tools/build-sounds.py --shake kenney_casino-audio.zip   # only the logo's shakes

Needs ffmpeg on PATH (except --bundle). Otherwise standard library only.

What it makes:
  roll-1.mp3 ... roll-6.mp3  a real throw of that many six-sided dice. Each clip is
                             trimmed so a short hand rattle leads in and the first
                             hit on the table lands LEAD seconds in, when the dice
                             touch down in the on-screen animation.
  pass.mp3                   dice scooped up off the table, with the top end eased.
  shake-1.mp3 ... -3.mp3     dice shaken in a cupped hand, for tapping the title's die.
  bust.mp3                   a short, dull "thunk-bwomp".
  pointers.mp3               a bright half-second chime for "All pointers!".
  three-kind.mp3             a soft two-note chime for three (or more) 2s to 6s.
  three-ones.mp3             a coin-like "ka-ching" for three 1s (1,000).
  straight.mp3               a quick six-note run up the scale for a 1-6 straight.
  six-kind.mp3               a celebration for six of a kind (10,000): a rising
                             arpeggio into a ringing chord with sparkles.
  game-over.mp3              a calm three-note phrase settling home, for the results screen.
  twinkle-1.mp3 ... -3.mp3   soft, short twinkles for the Starlight moon's easter egg (clicking
                             it on a computer): high bell pings, one picked per click.
  sounds.js                 every MP3 above as base64 text, which js/sound.js plays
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


def build_shake(src, n, dst):
    # Dice shaken in a cupped hand, for tapping the die in the title. The recordings rattle on
    # for about 1.5 s; the title's die wobbles for about half that, so each is cut to SHAKE_LEN
    # from where the rattle starts, with a soft fade out. Mono (it's a small sound) and a little
    # quieter than the game's own sounds, since it's only a bit of fun.
    tmp_dir = tempfile.mkdtemp()
    full = os.path.join(tmp_dir, 'full.wav')
    run(['-i', src, '-ac', '1', full])
    s = decode_mono(full)
    env = envelope(s)
    loud = max(env) if env else 0.0
    onset = next((i for i, v in enumerate(env) if v > loud * 0.3), 0) * WIN
    start = max(0.0, onset - 0.02)
    filters = [
        'atrim=start=%.3f:duration=%.3f' % (start, SHAKE_LEN), 'asetpts=PTS-STARTPTS',
        'highshelf=f=5000:g=-4',
        'afade=t=in:d=0.01',
        'afade=t=out:st=%.3f:d=0.15' % (SHAKE_LEN - 0.15),
    ]
    tmp = os.path.join(tmp_dir, 'shake.wav')
    run(['-i', full, '-af', ','.join(filters), tmp])
    s = decode_mono(tmp)
    rms = math.sqrt(sum(x * x for x in s) / len(s))
    peak = max(abs(x) for x in s)
    gain = min(-26.0 - db(rms), -4.0 - db(peak))
    run(['-i', tmp, '-af', 'volume=%.2fdB' % gain, '-ac', '1'] + MP3 + [dst])
    shutil.rmtree(tmp_dir, ignore_errors=True)
    print('shake-%d: %.2fs from %.2fs, mono, gain %+.1f dB' % (n, SHAKE_LEN, start, gain))


SHAKE_LEN = 0.6      # seconds of each shake kept (the title die wobbles about this long)
SHAKES = ['Audio/dice-shake-%d.ogg' % n for n in range(1, 4)]


def build_shakes(kenney_zip, work):
    extract(kenney_zip, SHAKES, work)
    for n in range(1, 4):
        build_shake(os.path.join(work, 'dice-shake-%d.ogg' % n), n, os.path.join(OUT, 'shake-%d.mp3' % n))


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


# Timbres for the synthesized notes: (frequency ratio, relative level, decay seconds) per partial.
BELL = [(1.0, 1.0, 0.30), (2.0, 0.25, 0.12), (2.76, 0.35, 0.08), (5.4, 0.12, 0.03)]   # glockenspiel-like
CHIME = [(1.0, 1.0, 0.40), (2.0, 0.10, 0.15), (3.0, 0.05, 0.08)]                       # soft and round
MARIMBA = [(1.0, 1.0, 0.16), (4.0, 0.25, 0.03), (9.9, 0.05, 0.01)]                     # short and woody
COIN = [(1.0, 1.0, 0.30), (2.0, 0.30, 0.10), (3.0, 0.20, 0.06), (4.2, 0.10, 0.03)]     # bright and metallic


def note(out, start, freq, partials, level=1.0, ring=1.0, attack=0.003):
    """Add one struck note to `out`: each partial plus a slightly detuned twin for shimmer."""
    i0 = int(start * SR)
    for ratio, amp, decay in partials:
        decay *= ring
        for detune in (1.0, 1.0035):
            w = 2 * math.pi * freq * ratio * detune / SR
            for i in range(i0, len(out)):
                t = (i - i0) / SR
                env = min(1.0, t / attack) * math.exp(-t / decay)
                if env < 1e-4 and t > 0.01:
                    break
                out[i] += 0.5 * level * amp * env * math.sin(w * (i - i0))


def build_pointers(dst):
    """A quick, bright rising arpeggio (C6 E6 G6 C7) with a glockenspiel-like bell tone."""
    out = [0.0] * int(SR * 0.55)
    notes = [1046.5, 1318.5, 1568.0, 2093.0]
    for k, f in enumerate(notes):
        last = k == len(notes) - 1
        note(out, 0.065 * k, f, BELL, level=1.0 if last else 0.8, ring=1.6 if last else 1.0)
    write_mp3(out, dst, 0.55, fade=0.05)
    print('pointers: %.2fs synthesized' % (len(out) / SR))


def build_three_kind(dst):
    """Three of a kind (2s to 6s): a soft, quick two-note chime a fourth apart (A5, D6)."""
    out = [0.0] * int(SR * 0.45)
    note(out, 0.0, 880.0, CHIME, level=0.75)
    note(out, 0.07, 1174.7, CHIME, level=1.0, ring=1.2)
    write_mp3(out, dst, 0.42, fade=0.06)
    print('three-kind: %.2fs synthesized' % (len(out) / SR))


def build_three_ones(dst):
    """Three 1s (1,000): a coin-like "ka-ching", a short B6 then a ringing E7, over a soft E6."""
    out = [0.0] * int(SR * 0.65)
    note(out, 0.0, 1975.5, COIN, level=0.7, ring=0.35)
    note(out, 0.075, 2637.0, COIN, level=1.0, ring=1.3)
    note(out, 0.075, 1318.5, CHIME, level=0.35, ring=1.2)
    write_mp3(out, dst, 0.5, fade=0.06)
    print('three-ones: %.2fs synthesized' % (len(out) / SR))


def build_straight(dst):
    """A 1-6 straight: six quick marimba notes running up (C6 D6 E6 G6 A6 C7), the last one ringing."""
    out = [0.0] * int(SR * 0.8)
    notes = [1046.5, 1174.7, 1318.5, 1568.0, 1760.0, 2093.0]
    for k, f in enumerate(notes):
        start = 0.055 * k
        if k == len(notes) - 1:
            note(out, start, f, MARIMBA, level=1.0, ring=1.8)
            note(out, start, f, BELL, level=0.45, ring=1.4)      # a bell on top so it lands brightly
        else:
            note(out, start, f, MARIMBA, level=0.8)
    write_mp3(out, dst, 0.55, fade=0.06)
    print('straight: %.2fs synthesized' % (len(out) / SR))


def build_six_kind(dst):
    """Six of a kind (10,000): a fast run up two octaves into a big ringing C major chord, with sparkles."""
    out = [0.0] * int(SR * 1.9)
    run = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568.0]       # C5 E5 G5 C6 E6 G6
    for k, f in enumerate(run):
        note(out, 0.045 * k, f, BELL, level=0.7)
    hit = 0.045 * len(run) + 0.02
    for f, lvl in ((523.25, 0.55), (1046.5, 0.9), (1318.5, 0.75), (1568.0, 0.75), (2093.0, 0.9)):
        note(out, hit, f, CHIME, level=lvl, ring=3.2)
        note(out, hit, f, BELL, level=lvl * 0.5, ring=2.0)
    # Sparkles: high pentatonic pings that thin out as the chord fades. Seeded, so rebuilds match.
    seed = 2024
    sparkle = [2093.0, 2349.3, 2637.0, 3136.0, 3520.0, 4186.0]
    t = hit + 0.06
    while t < 1.45:
        seed = (seed * 1103515245 + 12345) & 0x7fffffff
        f = sparkle[seed % len(sparkle)]
        note(out, t, f, BELL, level=0.35 * (1.5 - t), ring=0.5)
        t += 0.05 + 0.10 * (t - hit)
    # A gentle tremolo on the tail makes the chord shimmer.
    i0 = int(hit * SR)
    for i in range(i0, len(out)):
        out[i] *= 1.0 - 0.12 * (1 - math.cos(2 * math.pi * 7.0 * (i - i0) / SR)) / 2
    write_mp3(out, dst, 0.65, fade=0.25)
    print('six-kind: %.2fs synthesized' % (len(out) / SR))


def build_game_over(dst):
    """The results screen: a calm phrase settling home (G5, E5, then C5 with C6), softer than the chimes."""
    out = [0.0] * int(SR * 0.9)
    note(out, 0.0, 783.99, CHIME, level=0.7)
    note(out, 0.11, 659.25, CHIME, level=0.7)
    note(out, 0.22, 523.25, CHIME, level=0.85, ring=1.6)
    note(out, 0.22, 1046.5, CHIME, level=0.45, ring=1.6)
    note(out, 0.22, 1046.5, BELL, level=0.18, ring=1.2)      # a touch of shine on the last chord
    write_mp3(out, dst, 0.45, fade=0.2)
    print('game-over: %.2fs synthesized' % (len(out) / SR))


# The moon's twinkles: quiet and airy, high in the same C major pentatonic as the chimes, so
# they never clash with a scoring sound. Three of them, so clicking again doesn't repeat itself.
SPARKLE = [(1.0, 1.0, 0.18), (2.0, 0.18, 0.07), (2.76, 0.22, 0.05)]    # a short, glassy ping


def build_twinkle_1(dst):
    """Twinkle: three quick pings rising (G6 C7 E7), the last one ringing, with a faint G7 above."""
    out = [0.0] * int(SR * 0.5)
    for k, f in enumerate((1568.0, 2093.0, 2637.0)):
        note(out, 0.045 * k, f, SPARKLE, level=0.6 + 0.2 * k, ring=1.0 + 0.8 * (k == 2))
    note(out, 0.13, 3136.0, SPARKLE, level=0.25, ring=1.4)
    write_mp3(out, dst, 0.38, fade=0.08)
    print('twinkle-1: %.2fs synthesized' % (len(out) / SR))


def build_twinkle_2(dst):
    """Twinkle: a quick falling shimmer (A7 G7 E7 D7 C7), like light running down."""
    out = [0.0] * int(SR * 0.5)
    for k, f in enumerate((3520.0, 3136.0, 2637.0, 2349.3, 2093.0)):
        note(out, 0.035 * k, f, SPARKLE, level=0.75 - 0.08 * k, ring=0.8 + 0.25 * k)
    write_mp3(out, dst, 0.34, fade=0.08)
    print('twinkle-2: %.2fs synthesized' % (len(out) / SR))


def build_twinkle_3(dst):
    """Twinkle: two high notes (E7, G7) trading back and forth, fading, like a star flickering."""
    out = [0.0] * int(SR * 0.5)
    for k in range(5):
        note(out, 0.042 * k, 2637.0 if k % 2 == 0 else 3136.0, SPARKLE, level=0.85 * (0.8 ** k), ring=1.0 + 0.2 * k)
    note(out, 0.0, 1318.5, CHIME, level=0.18, ring=0.8)      # a touch of warmth underneath
    write_mp3(out, dst, 0.36, fade=0.08)
    print('twinkle-3: %.2fs synthesized' % (len(out) / SR))


SYNTHS = [('bust', build_bust), ('pointers', build_pointers), ('three-kind', build_three_kind),
          ('three-ones', build_three_ones), ('straight', build_straight), ('six-kind', build_six_kind),
          ('game-over', build_game_over), ('twinkle-1', build_twinkle_1), ('twinkle-2', build_twinkle_2),
          ('twinkle-3', build_twinkle_3)]


def build_synths():
    for name, fn in SYNTHS:
        fn(os.path.join(OUT, name + '.mp3'))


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


BUNDLE_NAMES = ['roll-%d' % n for n in range(1, 7)] + ['pass'] + ['shake-%d' % n for n in range(1, 4)] + [name for name, _ in SYNTHS]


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
    if argv and argv[0] in ('--synth-only', '--bust-only'):
        only = argv[1:]           # optionally just some of them: --synth-only straight six-kind
        unknown = [n for n in only if n not in dict(SYNTHS)]
        if unknown:
            sys.exit('Unknown sound %s. Synthesized sounds: %s' % (', '.join(unknown), ', '.join(dict(SYNTHS))))
        for name, fn in SYNTHS:
            if not only or name in only:
                fn(os.path.join(OUT, name + '.mp3'))
        write_bundle()
        return
    if len(argv) == 2 and argv[0] == '--shake':   # only the title die's shakes, from the Kenney pack
        work = tempfile.mkdtemp(prefix='tenk-sounds-')
        try:
            build_shakes(argv[1], work)
            write_bundle()
        finally:
            shutil.rmtree(work, ignore_errors=True)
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
        build_shakes(kenney_zip, work)
        build_synths()
        write_bundle()
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == '__main__':
    main(sys.argv[1:])
