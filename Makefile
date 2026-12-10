# Ten Thousand: the build steps a change needs before it's committed.
#
# The game itself needs no build (the files in the repo are the game), but some changes
# need a step before you commit. Run `make` after any change: each step only runs when
# it has something to do, so it's always safe, and it ends with the tests.
#
# Which changes need what:
#
#   You changed                                      Run          What happens
#   css/, js/, img/, index.html, sw.js, manifest     make         the version is bumped
#   an MP3 in sounds/ (your own recording)           make         sounds.js rebuilt, version bumped
#   the synthesized sounds in tools/build-sounds.py  make synth   MP3s remade (ffmpeg), then make
#   the roll or pass clips, or the source packs      make sounds  every MP3 remade from the zips
#                                                                 (ffmpeg, both zips), then make
#   tools/make-icons.py                              make         icons redrawn, version bumped
#   tools/make-moon.py or tools/moon-photo.jpg       make moon    img/moon.png repainted (Pillow),
#                                                                 then make
#   tests, README, this file, other tools            make         just the tests
#
# Targets:
#
#   make          same as make build: rebuild what's out of date, bump the version if a
#                 game file changed, run the tests
#   make check    change nothing; fail if the version still needs a bump or a test fails
#   make test     only the tests (Node.js, no packages)
#   make version  the "only if needed" version bump on its own
#   make bump     bump the version now, needed or not
#   make synth    remake the synthesized sounds (bust, chimes, jingles); needs ffmpeg
#   make moon     repaint the Starlight moon (img/moon.png) from the photo; needs Pillow
#   make sounds   remake every sound from the source zips; needs ffmpeg and the zips
#                 (ROLLING_ZIP= and KENNEY_ZIP= if they have other names)
#   make help     print this
#
# The version: every ?v= link in index.html and the cache name in sw.js share one
# version, so after a deploy browsers fetch every changed file fresh, never a mix of new
# and cached old ones. It's bumped once per commit: when a file the game ships differs
# from the last commit (git HEAD) and the version is still that commit's. After the first
# bump it stays put until you commit, however often you run make.
#
# Needs Python 3 and Node.js. Recipes only call those two, so this works from bash,
# PowerShell or cmd. Set PYTHON= or NODE= if yours have other names (make PYTHON=py).

ifeq ($(OS),Windows_NT)
PYTHON ?= python
else
PYTHON ?= python3
endif
NODE ?= node

# The two source packs for make sounds (download them first, see sounds/CREDITS.md).
ROLLING_ZIP ?= SFX Pack - Rolling Dice.zip
KENNEY_ZIP ?= kenney_casino-audio.zip

MP3S := $(wildcard sounds/*.mp3)
ICONS := icons/icon-192.png icons/icon-512.png icons/apple-touch-icon.png

.DEFAULT_GOAL := build
.NOTPARALLEL:
.PHONY: build check test version bump synth sounds moon help

build: sounds/sounds.js $(ICONS) version test
	$(info Build done. Commit when you're ready.)

check:
	$(PYTHON) tools/bump-version.py --verify
	$(NODE) tests/run.js

test:
	$(NODE) tests/run.js

version:
	$(PYTHON) tools/bump-version.py --if-needed

bump:
	$(PYTHON) tools/bump-version.py

# sounds/sounds.js carries every MP3 as base64. Rebuilt when an MP3 is newer.
sounds/sounds.js: $(MP3S) tools/build-sounds.py
	$(PYTHON) tools/build-sounds.py --bundle

# The Starlight moon's face, painted from the NASA photo. Its own target, not part of the
# build, since it needs Pillow (pip install pillow); img/moon.png is committed.
moon:
	$(PYTHON) tools/make-moon.py
	$(MAKE) build

# The app icons are drawn by a script. Redrawn when the script changes.
$(ICONS) &: tools/make-icons.py
	$(PYTHON) tools/make-icons.py

synth:
	$(PYTHON) tools/build-sounds.py --synth-only
	$(MAKE) build

sounds:
	$(PYTHON) tools/build-sounds.py "$(ROLLING_ZIP)" "$(KENNEY_ZIP)"
	$(MAKE) build

# make help prints the comment at the top of this file.
help:
	@$(PYTHON) -c "import itertools; [print(l[2:].rstrip()) for l in itertools.takewhile(lambda l: l.startswith('#'), open('Makefile', encoding='utf-8'))]"
