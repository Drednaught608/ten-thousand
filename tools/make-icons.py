#!/usr/bin/env python3
"""
Draw Ten Thousand's app icons into ../icons as PNG files (standard library only).

    python tools/make-icons.py

The icon matches the favicon: a cream die showing three pips on the diagonal,
the middle one red, here on the felt-green table. The die sits well inside the
middle of the square, so Android can crop the icon to a circle or rounded shape
("maskable") without cutting into it, and iOS can round the corners.

Makes icon-192.png and icon-512.png (for the web app manifest) and
apple-touch-icon.png (180 x 180, for iPhone and iPad home screens).
"""
import math
import os
import struct
import zlib

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'icons')
SS = 3   # supersampling per axis, for smooth edges

FELT_IN, FELT_OUT = (47, 138, 79), (24, 92, 50)
DIE_LIGHT, DIE_DARK = (255, 253, 246), (226, 214, 190)
PIP, PIP_ONE = (34, 30, 28), (196, 38, 46)
SHADOW = (12, 50, 27)


def mix(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def rounded_square_inside(x, y, cx, cy, half, r):
    """Is (x, y) inside a square centred on (cx, cy) with half-width `half` and corner radius `r`?"""
    dx, dy = abs(x - cx) - (half - r), abs(y - cy) - (half - r)
    if dx <= 0 or dy <= 0:
        return abs(x - cx) <= half and abs(y - cy) <= half
    return dx * dx + dy * dy <= r * r


def colour_at(x, y):
    """Colour at (x, y) in a 0..1 square."""
    # Felt: a soft radial gradient.
    d = min(1.0, math.hypot(x - 0.5, y - 0.42) / 0.75)
    c = mix(FELT_IN, FELT_OUT, d)
    half, r = 0.28, 0.07
    cx, cy = 0.5, 0.5
    # Drop shadow under the die.
    if rounded_square_inside(x, y, cx + 0.018, cy + 0.03, half, r):
        c = mix(c, SHADOW, 0.55)
    if rounded_square_inside(x, y, cx, cy, half, r):
        # The die face, lit from the top left.
        t = ((x - (cx - half)) + (y - (cy - half))) / (4 * half)
        c = mix(DIE_LIGHT, DIE_DARK, max(0.0, min(1.0, t)) ** 1.4)
        # Three pips on the diagonal, the middle one red.
        pr = 0.062
        for px, py, col in ((cx - 0.15, cy - 0.15, PIP), (cx, cy, PIP_ONE), (cx + 0.15, cy + 0.15, PIP)):
            dist = math.hypot(x - px, y - py)
            if dist <= pr:
                shade = 0.25 * (math.hypot(x - (px - pr * 0.35), y - (py - pr * 0.35)) / (pr * 1.4))
                c = mix(col, (0, 0, 0), min(0.35, shade))
    return c


def render(size):
    rows = []
    for j in range(size):
        row = bytearray([0])   # PNG filter: none
        for i in range(size):
            acc = [0.0, 0.0, 0.0]
            for sj in range(SS):
                for si in range(SS):
                    c = colour_at((i + (si + 0.5) / SS) / size, (j + (sj + 0.5) / SS) / size)
                    acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2]
            n = SS * SS
            row += bytes(int(round(v / n)) for v in acc)
        rows.append(bytes(row))
    return b''.join(rows)


def write_png(path, size):
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    raw = render(size)
    png = (b'\x89PNG\r\n\x1a\n' +
           chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0)) +
           chunk(b'IDAT', zlib.compress(raw, 9)) +
           chunk(b'IEND', b''))
    with open(path, 'wb') as f:
        f.write(png)
    print('%s: %d x %d, %d bytes' % (os.path.basename(path), size, size, len(png)))


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    write_png(os.path.join(OUT, 'icon-192.png'), 192)
    write_png(os.path.join(OUT, 'icon-512.png'), 512)
    write_png(os.path.join(OUT, 'apple-touch-icon.png'), 180)
