#!/usr/bin/env python3
"""
Bump Ten Thousand's version before publishing, so browsers fetch the new files.

GitHub Pages lets browsers cache files for about 10 minutes. Without a version
change, a returning player can get some new files and some cached old ones,
which can break the game until the cache expires. Every stylesheet and script
link in index.html ends in ?v=<version>, and sw.js names its offline cache after
the same version; this script updates all of them together.

Usage (standard library only, no packages):
    python tools/bump-version.py          # 7 -> 8
    python tools/bump-version.py 2.0      # set it to anything you like
    python tools/bump-version.py --check  # just print the current version

Run it, then commit and push as usual.
"""
import os
import re
import sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
INDEX = os.path.join(ROOT, 'index.html')
SW = os.path.join(ROOT, 'sw.js')

LINK = re.compile(r'((?:href|src)="(?:css|js|sounds)/[\w.-]+\.(?:css|js))\?v=([\w.-]+)(")')
SW_VERSION = re.compile(r"(var VERSION = ')([\w.-]+)(';)")


def read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


def write(path, text):
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)


def main(argv):
    index = read(INDEX)
    versions = sorted(set(m.group(2) for m in LINK.finditer(index)))
    if not versions:
        sys.exit('No ?v= links found in index.html.')
    current = versions[-1]
    if argv == ['--check']:
        print('Version %s%s' % (current, ' (mixed: %s)' % ', '.join(versions) if len(versions) > 1 else ''))
        return
    if argv:
        new = argv[0]
        if not re.fullmatch(r'[\w.-]+', new):
            sys.exit('Use letters, numbers, dots, dashes or underscores for the version.')
    elif current.isdigit():
        new = str(int(current) + 1)
    else:
        sys.exit('The current version (%s) isn\'t a whole number; give the new one, e.g. '
                 'python tools/bump-version.py 3' % current)

    index, n = LINK.subn(lambda m: m.group(1) + '?v=' + new + m.group(3), index)
    write(INDEX, index)
    sw = read(SW)
    sw, s = SW_VERSION.subn(lambda m: m.group(1) + new + m.group(3), sw)
    if not s:
        sys.exit('Updated %d links in index.html, but found no VERSION in sw.js.' % n)
    write(SW, sw)
    print('Version %s -> %s (%d links in index.html, and sw.js)' % (current, new, n))


if __name__ == '__main__':
    main(sys.argv[1:])
