#!/usr/bin/env python3
"""
Bump Ten Thousand's version before publishing, so browsers fetch the new files.

GitHub Pages lets browsers cache files for about 10 minutes. Without a version
change, a returning player can get some new files and some cached old ones,
which can break the game until the cache expires. Every stylesheet and script
link in index.html ends in ?v=<version>, and sw.js names its offline cache after
the same version; this script updates all of them together.

Usage (standard library only, no packages):
    python tools/bump-version.py              # 7 -> 8
    python tools/bump-version.py 2.0          # set it to anything you like
    python tools/bump-version.py --check      # just print the current version
    python tools/bump-version.py --if-needed  # bump only if it's needed (what `make` runs)
    python tools/bump-version.py --verify     # fail if a bump is needed (what `make check` runs)

--if-needed bumps once per commit: only when a file the game ships has changed since
the last commit (git HEAD) and the version is still the one HEAD has. Run it as often
as you like; after the first bump it does nothing until you commit. Needs git.

Normally `make` runs this for you. Then commit and push as usual.
"""
import os
import re
import subprocess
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


# The files the game ships (and browsers cache). A change to any of them needs a new version.
SHIPPED = ['index.html', 'sw.js', 'manifest.webmanifest', 'css', 'js', 'sounds', 'icons', 'img']


def git(*args):
    try:
        return subprocess.run(['git'] + list(args), cwd=ROOT, capture_output=True, text=True,
                              encoding='utf-8')
    except OSError:
        return None


def latest(versions):
    """The newest of some version strings (numbers compare as numbers)."""
    return sorted(versions, key=lambda v: (0, int(v), '') if v.isdigit() else (1, 0, v))[-1]


def bump_needed(current):
    """(needed, why): does the version need bumping before the next commit?"""
    head = git('show', 'HEAD:index.html')
    if head is None or head.returncode != 0:
        return None, 'git or a commit to compare with is missing, so it cannot tell'
    head_versions = set(m.group(2) for m in LINK.finditer(head.stdout))
    if head_versions and current not in head_versions:
        return False, 'already bumped since the last commit (%s -> %s)' % (latest(head_versions), current)
    status = git('status', '--porcelain', '--untracked-files=all', '--', *SHIPPED)
    if status is None or status.returncode != 0:
        return None, 'git status failed, so it cannot tell'
    changed = [line[3:] for line in status.stdout.splitlines() if not line.endswith('.md')]
    if not changed:
        return False, 'no game files changed since the last commit'
    shown = ', '.join(changed[:4]) + (' and %d more' % (len(changed) - 4) if len(changed) > 4 else '')
    return True, 'changed since the last commit: ' + shown


def main(argv):
    index = read(INDEX)
    versions = sorted(set(m.group(2) for m in LINK.finditer(index)))
    if not versions:
        sys.exit('No ?v= links found in index.html.')
    current = latest(versions)
    if argv == ['--check']:
        print('Version %s%s' % (current, ' (mixed: %s)' % ', '.join(versions) if len(versions) > 1 else ''))
        return
    if argv in (['--if-needed'], ['--verify']):
        needed, why = bump_needed(current)
        if len(versions) > 1:
            needed, why = True, 'the links have mixed versions (%s)' % ', '.join(versions)
        if needed is None:
            sys.exit('Version %s: %s. Run "make bump" (or this script with no arguments) to bump anyway.' % (current, why))
        if not needed:
            print('Version %s: no bump needed, %s.' % (current, why))
            return
        if argv == ['--verify']:
            sys.exit('Version %s needs a bump: %s. Run "make".' % (current, why))
        print('Bumping the version: %s.' % why)
        argv = []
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
