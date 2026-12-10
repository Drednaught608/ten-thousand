#!/usr/bin/env python3
"""
Paint the Starlight moon's face, img/moon.png, from the photo in tools/moon-photo.jpg (needs Pillow).

    python tools/make-moon.py

The photo is NASA's Lunar Reconnaissance Orbiter mosaic of the Moon's near side (public domain;
NASA/GSFC/Arizona State University). Shown as it is, it's a grey, finely cratered photograph,
which looks out of place among the theme's soft periwinkle glass. So it's repainted here, once,
ahead of time (doing it in the browser fails when the game is opened as a local file):

- blurred well past the craters, so only the big dark seas are left, as soft rounded shapes;
- flattened to a few gentle tones, eased into one another, for a softly illustrated look;
- coloured in the theme's moonlit palette: lavender-white highlands over pale periwinkle seas;
- cut to a clean round disc with a see-through outside.

js/sky.js draws the phase, earthshine and glow over it.
"""
import os

from PIL import Image, ImageDraw, ImageFilter, ImageStat

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, 'moon-photo.jpg')
OUT = os.path.join(HERE, '..', 'img', 'moon.png')

SIZE = 160            # px: the moon is 40 CSS px across, so this is sharp on 2x screens with room to spare
WORK = 4 * SIZE       # painted larger, then shrunk, for smooth edges
BLUR = WORK * .015    # how soft: enough to melt the craters, not the seas

LAND = (238, 240, 255)   # highlands: lavender-white, like the theme's text (#e8ecff) but lighter
SEA = (176, 183, 229)    # seas: pale periwinkle, a lighter cousin of the theme's accent (#a9b8ff)


def smooth(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def main():
    photo = Image.open(SRC).convert('L').resize((WORK, WORK), Image.LANCZOS)
    soft = photo.filter(ImageFilter.GaussianBlur(BLUR))

    disc = Image.new('L', (WORK, WORK), 0)
    ImageDraw.Draw(disc).ellipse((2, 2, WORK - 3, WORK - 3), fill=255)
    inner = Image.new('L', (WORK, WORK), 0)          # the middle of the disc: the blur darkens the rim
    ImageDraw.Draw(inner).ellipse((WORK * .12, WORK * .12, WORK * .88, WORK * .88), fill=255)
    stat = ImageStat.Stat(soft, inner)
    mean, sd = stat.mean[0], max(1.0, stat.stddev[0])

    # Lightness, 0 sea .. 1 highland: gentle contrast around the average, eased twice so it
    # settles into soft bands instead of a photo's continuous detail.
    def tone(v):
        return smooth(smooth(.62 + (v - mean) / sd * .3))

    lut = [tone(v) for v in range(256)]
    channels = [soft.point([round(SEA[c] + (LAND[c] - SEA[c]) * lut[v]) for v in range(256)]) for c in range(3)]
    face = Image.merge('RGB', channels)

    # The blur pulls the black around the photo in at the rim; fill the rim with highland colour
    # instead, fading in over the outer edge, so the limb is clean.
    rim = Image.new('L', (WORK, WORK), 0)
    ImageDraw.Draw(rim).ellipse((WORK * .06, WORK * .06, WORK * .94, WORK * .94), fill=255)
    rim = rim.filter(ImageFilter.GaussianBlur(WORK * .025))
    face = Image.composite(face, Image.new('RGB', (WORK, WORK), LAND), rim)

    face.putalpha(disc)
    face = face.resize((SIZE, SIZE), Image.LANCZOS)
    face.save(OUT, optimize=True)
    print('wrote', os.path.relpath(OUT), '(%d bytes)' % os.path.getsize(OUT))


if __name__ == '__main__':
    main()
