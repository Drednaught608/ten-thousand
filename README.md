# Ten Thousand

A browser version of the dice game **Ten Thousand**, with six animated 3D dice, sound effects, 1–6 players and computer opponents.

It's plain HTML, CSS and JavaScript with no build step, so you can open `index.html` straight from disk or host it on GitHub Pages, where it can also be installed on a phone and played offline.

## How to play

Roll six dice, set aside the ones that score, and either roll the rest to build your turn or bank the points. Roll a set with nothing that scores and you bust, losing the turn's points. The first to the target (10,000 by default) starts the final round: everyone else gets one more turn, and the highest score wins.

| Combination | Points |
|---|---|
| Single 1 | 100 |
| Single 5 | 50 |
| Three 1s | 1,000 |
| Three of a kind (2–6) | face × 100 |
| Four of a kind | face × 100 + 50 |
| Five of a kind | face × 100 + 50 + 50 |
| Six of a kind | 10,000 |
| Straight 1–6 | 2,000 |

- You must set aside at least one scoring die after every roll.
- **All pointers:** if every die in a roll scores, set them all aside and roll all six again.
- Combinations only count within a single roll. Four 1s are three 1s plus a single 1 (1,100). Three pairs don't score (that's Farkle).
- The opening minimum (750 by default) is how much you need in one turn to get on the board.

### Controls

- Click dice to pick which to keep; the rest are rolled again. Clicking one of three or more of a kind picks the whole set (take off any you don't want one at a time); with four or five 1s or 5s it picks three, since the rest score as singles. A die that only scores in a straight picks the straight. Dice that don't score are dimmed.
- With nothing picked, **Roll** keeps every scoring die, and **Bank** banks them all.
- Keyboard: `1`–`6` pick dice, `R` roll, `B` bank.
- The header has two buttons: the speaker (steps through high, medium, low and mute) and the ☰ menu (**New game**, **Records**, **How to play**, **Settings**, and on phones **Game log** and **Scoring**).

## Setting up a game

- 1–6 players, any of them computers. Players take turns in the order of the boxes; drag a box by its number (it has a six-dot grip) to change the order, or use the arrow keys on the number.
- Leave a name box empty to use its grey hint ("Player 1", "Player 2"…), or type a name, which is remembered for next time.
- Computer players get a name from a pool of six (Earl, Rick, June, Opal, Gus and Edna), never one already in use.
- Choose the target (2,500, 5,000 or 10,000) and the opening minimum.

## Settings

All settings are remembered and apply straight away:

- **Theme** (see below).
- **Volume:** a slider for any level, with a mute button. Changing it plays a short sound at the new level.
- **Computer speed:** Relaxed, Normal or Fast.
- **Help text:** show or hide the keyboard shortcuts line, the "Dice you set aside appear here" note, and the reminder of how much you need to get on the board.

The game's version ("v37") shows small in the bottom corner of Settings, so you can check which one a phone or the installed app is running. It's the `?v=` number `make` bumps once per commit.

## Themes

The dice are the same in every theme. Settings shows them in two rows, Dark and Light, so each pair lines up.

- **Cozy dark** (the default) and **Cozy light**: warm browns and gold, or parchment, on a textured linen or paper background.
- **Dark** and **Light** (shown as "Simple"): plain themes with neutral greys and blue accents.
- **Starlight**: a night sky with twinkling stars, the odd shooting star and a soft aurora, glassy panels, soft rounded headings, and an indigo felt table.
  - The moon shows tonight's real phase, worked out from the device's clock. It's painted from a NASA photo, and its glare washes out nearby stars as it fills out.
  - Hover over the moon (or tap it on a phone) to see the phase's name.
  - Tap the title and its glow brightens for a moment, then settles back.
  - With reduced motion turned on in the system settings, the sky keeps still.
- **Doodle**: a child's sketchpad, with crayon drawings, a spiral binding, and the game drawn on by hand.
  - Tap the smiley next to the title and it hops and spins.

## On a phone

- The game fits one screen with no scrolling. The scoreboard becomes a row along the bottom, and **Scoring** and **Game log** move to the ☰ menu.
- Tablets fit one screen too, keeping the side panels: the dice table resizes to fit, and the scoreboard and game log scroll inside their panels if needed.
- Served over https (as on GitHub Pages), it can be added to the home screen, where it opens full-screen and works offline:
  - **iPhone / iPad (Safari):** Share → **Add to Home Screen**.
  - **Android (Chrome):** menu → **Add to Home screen** or **Install app**.
- On iPhone and iPad the installed app keeps its own saved game and records, separate from Safari's.

## For developers

### Building

The files in the repo are the game; nothing needs building to run it. Before each commit, run `make` (needs Python 3 and Node.js). It only does what's needed:

- bumps the `?v=` version on the scripts (once per commit), so browsers don't mix new files with cached old ones;
- rebuilds `sounds/sounds.js` if an MP3 changed, and redraws the icons if their script changed;
- runs the tests.

The top of the [Makefile](Makefile) lists which change needs which command (`make`, `make synth`, `make sounds`, `make moon`). `make help` prints it.

### Tests

`make test` (or `node tests/run.js`, no packages needed) tests the scoring, turns, dice picking, saving, settings and sound start-up. It also plays 300 computer-only games, saving and reloading at every step, and loads thousands of randomly damaged saves. For a longer hunt, set `FUZZ_RUNS` (and optionally `FUZZ_SEED`), for example `FUZZ_RUNS=50000 node tests/run.js`.

### Deploying to GitHub Pages

Push the repo, then in **Settings → Pages** choose **Deploy from a branch**, with `main` and `/ (root)`.

### Saving

Everything is saved in `localStorage`, under keys starting `tenthousand.` so they don't clash with other projects on the same site:

| Key | What |
|---|---|
| `tenthousand.session.v1` | the game in progress, dice and selection included |
| `tenthousand.records.v1` | finished games, for the Records screen |
| `tenthousand.settings.v1` | the last New game setup |
| `tenthousand.prefs.v1` | Settings (theme, computer speed, help text) and whether the Scoring table was left open |
| `tenthousand.sound.v1` | the volume, 0–100 |

A reload can't change a game:

- Each change is saved before it's shown, so reloading mid-roll shows the same dice, and a bust stays a bust.
- The saved game is the one true copy. Every save gets a stamp, so a second tab can't play over a game that's moved on; other tabs pick up the change instead.
- A finished game is recorded once.

### Sound effects

The sounds are MP3s in `sounds/`, played with Web Audio (`js/sound.js`). `sounds/sounds.js` holds them as base64 text, because a page opened from `file://` can't load the MP3s directly.

| File | When it plays |
|---|---|
| `roll-1.mp3` … `roll-6.mp3` | a roll of that many dice (real recordings) |
| `pass.mp3` | the dice passing to the next player |
| `bust.mp3` | a bust |
| `pointers.mp3` | all pointers |
| `three-kind.mp3` | three or more 2s–6s |
| `three-ones.mp3` | three or more 1s |
| `straight.mp3` | a straight |
| `six-kind.mp3` | six of a kind |
| `game-over.mp3` | the results screen |
| `twinkle-1.mp3` … `twinkle-3.mp3` | an easter egg: clicking the Starlight moon on a computer |
| `shake-1.mp3` … `shake-3.mp3` | tapping the die in the title, which gives it a shake |

- Browsers only allow sound after the first tap or key press on the page (Safari and iPhones always; Chrome often allows it straight away on a site you've played before).
- Phones can lose sound after being in the background or interrupted by a call; the game swaps in a fresh audio player when that happens, without slowing your next tap.
- On iPhone and iPad, the silent switch mutes the game.

The recordings come from two free CC0 packs ([sounds/CREDITS.md](sounds/CREDITS.md)); `tools/build-sounds.py` trims them and synthesizes the chimes. `make sounds` rebuilds everything from the packs' zips (needs ffmpeg), and `make synth` just the synthesized sounds. To use your own recording, replace an MP3 and run `make`.

### Dev mode

Add `?dev` to the address (`index.html?dev`) for testing tools:

- **Dev roll buttons** under the game roll preset faces: six of a kind, a straight, three 1s, all pointers, a bust and more.
- **Next roll** sets the next roll's faces one die at a time (or every roll's, with **Every roll** ticked).
- **Dev** in the ☰ menu plays any sound and resets the dev session.

Dev mode never touches your real game, records or settings. It keeps its own in the tab's `sessionStorage`, so they survive a reload but go when the tab closes, and each tab is separate. Games played with chosen faces aren't recorded.

### Files

```
index.html             page markup and popups
css/style.css          themes, layout, the table, 3D dice, animations
js/scoring.js          scoring rules (TenK.Scoring)
js/storage.js          saving (TenK.Storage)
js/game.js             the game's rules and turns (TenK.Game)
js/ai.js               computer player (TenK.AI)
js/dice.js             3D dice and the roll animation (TenK.Dice)
sounds/sounds.js       the sounds as base64, generated (TenK.SoundData)
js/sound.js            sound playback and volume (TenK.Sound)
js/app.js              the game on screen: input, rendering, computer turns
js/dev.js              dev mode tools (TenK.Dev)
js/sky.js              Starlight's stars, shooting stars and moon (TenK.Sky)
sounds/                the MP3s and their credits
img/moon.png           the Starlight moon, painted from a NASA photo (public domain)
fonts/                 Nunito, Starlight's heading font (SIL Open Font License, fonts/OFL.txt)
icons/                 app icons
manifest.webmanifest   install details for Add to Home Screen
sw.js                  service worker for offline play (https only)
tests/run.js           the tests
Makefile               the build steps (see Building)
tools/                 build scripts: sounds, icons, the moon picture, the version bump
```

The scripts load in that order as classic `<script>` tags and share one global, `window.TenK`.

Some fixes for the installed iPhone app (the screen's real height, a gap under the status bar for an iOS 26.1 shading bug) are explained in comments in `js/app.js` and `css/style.css`.
