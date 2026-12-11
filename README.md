# Ten Thousand

A browser version of the dice game **Ten Thousand**. It has six animated 3D dice with sound effects, all pointers, busts, a final round, and optional computer opponents.

Everything is plain HTML, CSS and JavaScript. There is no build step, no npm and no ES modules, so you can open `index.html` straight from disk (`file://`) or host it on GitHub Pages.

## Playing

- Open `index.html` in a browser.
- Scoring dice are called pointers, and non-scoring dice are dimmed.
- With nothing selected, **Roll** keeps every scoring die and rolls the rest, and **Bank** banks them all.
- Selecting is exclusionary: once you click dice, only the selected dice are kept and the others are rolled again.
- Dice that only score as part of a group select together. Clicking one of three 3s selects all three, clicking any die of a straight selects the whole straight, and clicking one of them again deselects the group. Dice that score on their own (1s and 5s) are picked one at a time, so one of three 5s can be kept by itself.
- **Bank** adds your turn total to your score. The scoreboard score rolls up to its new value (and its bar with it) instead of jumping.
- Keyboard: `1`–`6` toggle dice, `R` roll, `B` bank.
- The header has just two buttons, at every screen size. The speaker steps through the volume: high, medium, low, muted, then high again (the icon shows two waves, one, none, or a cross). The ☰ menu holds **New game**, **Records**, **How to play** and **Settings**, plus **Game log** and **Scoring** on phones, where those aren't side panels.
- **Settings** has the theme, a volume slider for any level in between (letting go plays a sound at the new level, and the speaker beside it mutes and unmutes) the computer's speed (Relaxed, Normal or Fast), and whether help text shows: the line of keyboard shortcuts under the Roll and Bank buttons (larger screens only; phones don't show it) and the "Dice you set aside appear here" note in the empty Set Aside tray. All are remembered and apply straight away, even partway through a computer's turn.
- Six themes. **Cozy dark** (the default: warm browns and gold) and **Cozy light** (the same style in parchment colours) have a textured background: linen in Cozy dark, paper in Cozy light. Each is SVG noise lit from one side, so it shows as real surface relief, blended into the background colour. **Dark** and **Light** are plain themes like most sites use (neutral greys, blue accents, no serif headings). Two fun ones restyle the table too: **Starlight** (a starfield with nebulae and a soft aurora drifting down each side, where every star twinkles and now and then a shooting star streaks behind the game, from a random place, in a random direction and with its own streak length, a moon by the scoreboard (beside it on wide screens, under it otherwise; on a phone, glowing through the glass of the Set Aside box), painted from a real NASA photo of the Moon, softened to just its big seas and coloured in the theme's lavender and periwinkle, showing tonight's real phase (worked out from the device's date and clock, no internet needed) with a glare that grows as it fills out, a haze around it that washes out the stars nearby, faint ones first, as a bright moon does in a real sky; hovering over the moon shows a small label naming its phase, fading in and out (on a touch screen, tap the moon; the label stays until the next tap anywhere) (in dev mode, clicking it also steps through the phases, shift-click to step back, and the phase is kept across a reload with the other dev settings), glassy panels, soft moonlit blues, soft rounded headings (Nunito, bundled so it looks the same everywhere), and an indigo felt table in a soft dark wood frame; with reduced motion turned on in the system settings, the sky and aurora keep still) and **Doodle** (a child's sketchpad: crayon drawings all over plain paper, from a house and stick-figure people to a cat, a rocket, a fish, balloons and a boat, with a spiral binding along the top, and the game drawn on by hand, with wobbly ink-outlined stickers traced twice in pencil, slight tilts, crayon-hatched buttons, squiggle-underlined headings and handwritten lettering). The dice are the same in every theme. The cozy and fun themes also colour the scrollbars to match (where the browser allows it). In Settings they're in two rows, Dark (Cozy, Simple, Starlight) and Light (Cozy, Simple, Doodle), so each family's pair lines up in a column. The theme is applied before the page shows, so it never flashes in the wrong colours.
- On phones, the game fits on one screen without scrolling, and when it fits, page scrolling and the bounce are switched off so a swipe never drags the screen (a screen too short for the game still scrolls). The scoreboard shrinks to a row of small squares along the bottom, and the dice table takes whatever room is left. **Scoring** and **Game log** (side panels on wider screens) are in the ☰ menu.
- The rules open with the scoring table folded away under **Scoring**, one tap to expand.

Each game has 1–6 players, and any of them can be a computer. Name boxes start empty, with the name each player will get shown as a grey hint. People without a typed name get a number by their place among all the people (named or not, computers skipped): just "Player" if there's only one person, otherwise "Player 1", "Player 2" and so on ("Dev" in dev mode). So with "Michael" in the first box, an empty second person box is "Player 2". Computer players get a random name from a pool of six (Earl, Rick, June, Opal, Gus and Edna, one for each of the most players a game can have), never one another player already has. Leave a box empty to use its hint, or type a name, which is remembered for the next game. Ticking Computer swaps an empty box's hint between the two kinds; a typed name is left alone. Players take turns in the order of the boxes. To change it, drag a box up or down by its number, which carries a six-dot grip (mouse or finger), or focus the number and use the up and down arrow keys. You can also choose the target (2,500 / 5,000 / 10,000) and the opening minimum. How fast the computer plays is in Settings, for every game.

## Local multiplayer

Everyone on the same Wi-Fi can play together, each on their own phone (or computer). Open the menu and pick **Local multiplayer**:

- **Host a game** opens a lobby. Everyone else on the Wi-Fi taps the game under **Games nearby** and appears in the host's list with their name. The host drags players into turn order (the same six-dot grip as New game), can add computers or extra players who share the host's phone, picks the target and opening minimum, and starts. Guests see the lobby and wait, and can change their own name.
- **During the game** each person plays only on their own turn, on their own phone. The host's device runs the game: every roll, pick and bank goes through it and comes back to everyone, so each screen shows the dice tumbling, the chimes and the scores rolling up together. The computer players run on the host. A small pill in the header shows the connection ("3 here", "Reconnecting…").
- **Phones going to the home screen** is normal: that player's card is marked *away*, and when it's their turn everyone sees "Waiting for Alex to come back…". After 45 seconds the host can let the computer play for them (**Computer plays for Alex**) until they're back. Coming back to the app reconnects by itself.
- **Closing the app**: the game is saved on the host's device after every move. When the host opens the app again the game carries on, and guests reconnect on their own. A guest who comes back to a game that isn't running (the host's app is closed, or the game ended) is told so, with **Try again** or **Back to my game**.
- **Continue later** (host's menu) pauses the game for everyone; the host resumes it from Local multiplayer, and the others rejoin it from Games nearby. **Leave multiplayer game** (a guest's menu) goes back to your own game. Your own game on each device is never touched by a multiplayer game.
- When it's over, Rematch (host only) starts again with everyone in the same seats. Each device keeps the result in its own Records.

How it works: there's no server of our own. To find each other, devices use the Wi-Fi's public address (every device on a home Wi-Fi shares the router's), which a free STUN server reports, the same kind every video call uses. From it come a private room name and an encryption key. Free public MQTT brokers then pass two kinds of short, encrypted messages in that room: the host's listing of its game, and the handshake that connects a guest to it. After that the devices talk directly over WebRTC, across the Wi-Fi, and the brokers play no part. So finding a game needs an internet connection, but the play itself stays on your Wi-Fi. Phones on mobile data, or behind a VPN, have a different address and won't see the game; everyone should be on the Wi-Fi. Local multiplayer needs the game opened from its web address (not from a file). In dev mode each tab is its own device (dev mode keeps its data per tab), so two `?dev` tabs can play each other for testing.

## Scoring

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

Three pairs don't score (that's Farkle, not Ten Thousand). Four and five 1s aren't special: three 1s score 1,000, and each extra 1 is a single 1 worth 100, so four 1s score 1,100.

- You must set aside at least one scoring die after every roll.
- If a roll has no scoring dice, you bust and lose the turn's points.
- **All pointers:** if every die in a roll scores, set them all aside and roll all six again to keep building the turn. The banner appears on the roll where it happens.
- When someone reaches the target, every other player gets one final turn. The highest score wins.

## Saving

The game is saved to `localStorage` after every action, silently (you're only told if saving stops working):

- `tenthousand.session.v1`: the game in progress, including dice on the table and your current selection. Reload or close the tab and you pick up exactly where you left off.
- `tenthousand.records.v1`: finished games, used for the Records screen (biggest single turn, fewest turns to the target in solo games, player standings, recent games).
- `tenthousand.settings.v1`: the last game setup (players, target, opening minimum).
- `tenthousand.prefs.v1`: Settings (the theme and the computer's speed), and whether the Scoring table under the scoreboard was left open. Before it was a setting, each game had its own speed; the first load takes the last one used.
- `tenthousand.sound.v1`: the volume, 0 to 100 (0 is muted). Older saves of `on` and `off` load as full volume and muted.

Another tab of the game picks up a changed theme, volume or speed straight away.

Keys are prefixed so they don't collide with other projects on the same `username.github.io` origin. The [dev menu](#dev-menu) mode (`?dev`) never touches any of them; it uses `sessionStorage` instead.

## Sound effects

The sounds are MP3 files in `sounds/`. `sounds/sounds.js` holds the same files as base64 text, and `js/sound.js` plays them through the Web Audio API. A plain script file loads from `file://` too, where fetching the MP3s would be blocked. Web Audio only needs unlocking once, by the first tap or key press, then plays instantly with no further gestures, so phones also hear the computer's turns. Unlocking takes a moment on iPhone, so a sound asked for during that first tap (the first throw) is queued and plays as soon as audio is ready instead of being dropped. If Web Audio isn't available, the MP3s play through `<audio>` elements instead.

| File | When it plays |
|---|---|
| `roll-1.mp3` … `roll-6.mp3` | a roll: a real recording of that many six-sided dice being thrown |
| `pass.mp3` | the dice pass to the next player: the dice being scooped up |
| `bust.mp3` | a roll with no scoring dice: a short thunk |
| `pointers.mp3` | a roll where every die scores: a quick rising chime |
| `three-kind.mp3` | three or more 2s to 6s in a roll: a soft two-note chime |
| `three-ones.mp3` | three or more 1s in a roll (1,000): a coin-like "ka-ching" |
| `straight.mp3` | a 1-2-3-4-5-6 straight: a quick run up the scale |
| `six-kind.mp3` | six of a kind (10,000): a rising fanfare into a ringing chord with sparkles |
| `game-over.mp3` | the results screen opening: a calm three-note phrase settling home |
| `twinkle-1.mp3` … `twinkle-3.mp3` | an easter egg: clicking the Starlight moon on a computer (not a phone, not in dev mode) plays one, never the same twice running, while a little burst of sparkles drifts out from it |

A roll plays one of these, biggest first: six of a kind (with a "Ten Thousand!" banner, the game's namesake), a straight (with a "Straight! 2,000" banner), all pointers, three 1s, then another three of a kind. Six of a kind and a straight always use all six dice, so they take the place of the all-pointers banner and chime. Any other all-pointers roll plays the all-pointers chime, even if it includes three 1s or another three of a kind. When a three (or more) of a kind isn't all pointers, its dice also glow for a moment and their score floats up off them (brighter for three 1s).

The dice recordings come from two free CC0 packs, listed in [sounds/CREDITS.md](sounds/CREDITS.md). `tools/build-sounds.py` turns them into these files. It trims each clip, lines up the first impact with the on-screen landing, evens out the volume, and synthesizes the bust sound and the chimes and jingles. To rebuild, download both zips into the project folder and run `make sounds` (it uses the zips' default names; set `ROLLING_ZIP=` and `KENNEY_ZIP=` for others), or directly:

```
python tools/build-sounds.py "SFX Pack - Rolling Dice.zip" kenney_casino-audio.zip
```

The script needs ffmpeg. `make synth` (`--synth-only`) rebuilds just the synthesized sounds, without the zips; to rebuild only some, name them: `python tools/build-sounds.py --synth-only straight six-kind`. You can also replace any MP3 with your own recording of the same name, then run `make`, which rebuilds `sounds.js` (no ffmpeg needed for that).

The game tries to have sound from the moment the page opens, so a game reloaded on the computer's turn isn't silent. Whether that's allowed is the browser's call: Chrome and Edge usually allow it on a site you've played before, but Safari and every iPhone and iPad browser block audio until the first tap, click or key press anywhere on the page. Sounds asked for before then are skipped, not saved up. On iPhone and iPad, Web Audio follows the silent switch, so the game is quiet while the phone is on silent.

Phones can lose sound without saying so: after the game has been in the background, or the system took the speaker for a moment (a call, an alarm, another app's sound), iPhones especially can leave the audio silent while it still reports it's playing. So whenever the game comes back to the screen, or the system interrupts its audio, the next tap or key press quietly swaps in a fresh audio player (keeping the sounds already loaded, so that tap's own sound is heard). Other taps do nothing extra. Computers don't have this problem, so there the audio is only woken up.

## Dev menu

Open the page with `?dev` on the end of the address (`index.html?dev`, or `https://you.github.io/ten-thousand/?dev`) to get dev tools under the game, below the keys line.

- **Dev roll buttons**, one for each preset: Ten Thousand with six 4s or six 1s, a straight, three 1s, three, four or five of a kind, all pointers, and a bust. Each button shows its dice. Clicking one rolls those faces straight away, just as Roll would, keeping the selected (or scoring) dice first. They only work when Roll does, on a person's turn.
- **Next roll**: six dice to set the faces of the next roll one by one (click a die to step through ? for random, then 1 to 6). The next Roll uses them, the computer's too, and then they reset, unless **Every roll** is ticked. **Clear** sets them all back to random. A pill on the table shows what the next roll is set to.

When a roll uses fewer than six dice, only the first faces count, and the rest are dimmed. On a phone the roll buttons are one row that scrolls sideways.

**Dev** in the ☰ menu opens a dev menu where you can:

- play any of the sound effects;
- **Reset dev session**: wipe this tab's dev game, records, settings, volume and chosen faces, then reload as if the tab were new.

Dev mode is only for testing, so it never reads or writes localStorage. It keeps its own game, records, settings, volume and chosen faces in the tab's `sessionStorage` instead. They survive a reload, so you can change code and refresh without losing your test setup, and they're gone when you close the tab. Each tab gets its own dev game, and your real game is still there when you drop `?dev`. People default to "Dev" (or "Dev 1", "Dev 2"…) instead of "Player". Without `?dev`, none of this shows.

## Building

The game needs no build to run: the files in the repo are the game. Before a commit, though, run `make`. It rebuilds `sounds/sounds.js` if an MP3 changed and redraws the icons if their script changed. It also bumps the `?v=` version (once per commit) if a game file changed, so browsers fetch the new files instead of mixing them with cached old ones. Then it runs the tests. Each step only runs when it's needed, so `make` is always safe. It needs Python 3 and Node.js.

The checklist of which changes need which command (`make`, `make synth` or `make sounds`), and the other targets, are at the top of the [Makefile](Makefile). `make help` prints them.

## Deploying to GitHub Pages

Push the repo, then go to **Settings → Pages** and choose **Deploy from a branch**, with `main` and `/ (root)`. Pages serves the files as they are, so there's no build on GitHub's side. Run `make` before each commit (see [Building](#building)) so the version is bumped.

## Installing on a phone

Served over https (GitHub Pages), the game can be added to a phone's home screen. It then opens full-screen without browser bars and works offline:

- **iPhone / iPad (Safari):** Share → **Add to Home Screen**.
- **Android (Chrome):** menu → **Add to Home screen** or **Install app**.

This uses `manifest.webmanifest`, the icons in `icons/`, and a service worker, `sw.js`. The service worker is network-first: it always asks the server first and only answers from its cache when offline, so a new version shows up as soon as it's published. It's skipped entirely when the page is opened from `file://`, which plays exactly as before, just without the install option.

On iPhone and iPad, the home-screen app keeps its own saved game and records, separate from the same page in Safari.

The installed app behaves a little more like a native game than the page in a browser tab: pinch zoom is off. In a normal browser tab, pinch zoom still works.

Since iOS 26.1, iOS draws a shadow or fade where the status bar meets an installed web app. This is a known WebKit bug with no confirmed workaround ([301994](https://bugs.webkit.org/show_bug.cgi?id=301994), [305546](https://bugs.webkit.org/show_bug.cgi?id=305546)). The fade sits just below the status bar, over the top of the page, so the installed iPhone and iPad app adds 24px of extra space above the top bar (`--top-gap` in `css/style.css`). That keeps the logo and menu button clear of it, and the fade only covers that empty strip of header colour. A normal browser tab doesn't get the gap, since Safari doesn't draw the fade there.

On a phone the game is exactly one screen tall, so it needs the screen's real height. The installed iPhone app with a dark theme draws under the status bar, and in that mode iOS can report the screen short by the status bar's height, typically on the first launch after it's added to the home screen. That left an empty strip under the game until the app was relaunched. So `js/app.js` measures the height itself (`measureScreen`) and measures again on resizing, turning the phone, coming back to the app and switching themes. When the reported height is short by about the status bar's height there, it uses the screen's full height instead.

The icons are drawn by `tools/make-icons.py` (standard library only). After changing it, `make` redraws them. The Starlight moon's face is painted by `tools/make-moon.py` from the NASA photo in `tools/moon-photo.jpg` (softened and recoloured to suit the theme); it needs Pillow, so it has its own step: `make moon`.

## Tests

The scoring rules, turn logic, dice selection, save repair, dev-mode storage, volume and settings have tests that need only Node.js (no npm or packages). `make` runs them, or on their own:

```
make test
```

(That's `node tests/run.js`, which also works without make.)

It also plays 300 computer-only games, saving and reloading the state at every step, and exits with an error if anything fails. The save tests check that a reload can't undo a roll or a bust, that a second tab can't play over the game, and that randomly damaged saves either load as a sound game or are refused. For a longer hunt through damaged saves, set `FUZZ_RUNS` (and optionally `FUZZ_SEED`), for example `FUZZ_RUNS=50000 node tests/run.js`.

## Saving

The game is saved the moment anything changes, before it's shown: a roll is saved before the dice start tumbling, so reloading mid-roll shows the same dice, and a bust stays a bust. The computer's moves are worked out from the saved dice, so it plays the same after a reload. Nothing random happens when a game loads.

The saved game is the one true game. Every save gets a new stamp, and before any move (a roll, a bank, picking a die, a computer move) the page checks the saved stamp is still the one it wrote. If another tab, or the same page restored from the browser's back/forward cache, has moved the game on, the page picks that up instead of acting on its old copy, so a second tab can't roll again over a bad roll. Other open tabs also update as soon as the game changes. The computer pauses while the page isn't on screen and carries on when you come back. A finished game is added to the records once, keyed by its id.

## Files

```
index.html        page markup and dialogs
css/style.css     themes, layout, felt table, 3D dice, animations
js/scoring.js     scoring rules (TenK.Scoring)
js/storage.js     localStorage persistence (TenK.Storage)
js/game.js        game state machine (TenK.Game)
js/ai.js          computer player (TenK.AI)
js/dice.js        3D dice and roll animation (TenK.Dice)
sounds/sounds.js  the sound effects as base64 data (TenK.SoundData), generated
js/sound.js       sound effect playback and volume (TenK.Sound)
js/app.js         UI wiring, rendering, CPU turns, local multiplayer screens
js/mp.js          local multiplayer: host and guest, seats, moves, away and rejoining (TenK.MP)
js/net.js         local multiplayer: finding each other (STUN, public MQTT brokers) and direct WebRTC links (TenK.Net)
js/dev.js         dev tools for rigging rolls, and the dev menu for sounds, with ?dev (TenK.Dev)
js/sky.js         the Starlight theme's twinkling starfield, shooting stars and moon (today's phase), drawn on canvases (TenK.Sky)
sounds/           sound effect MP3 files and their credits
sw.js             service worker for offline play when installed (http(s) only)
manifest.webmanifest  install details for Add to Home Screen
icons/            app icons for phones
img/moon.png      the Starlight moon's face, painted by tools/make-moon.py from NASA's Lunar Reconnaissance Orbiter photo of the near side (tools/moon-photo.jpg)
fonts/nunito-latin.woff2  Nunito, Starlight's heading font (Latin characters, every weight); SIL Open Font License, fonts/OFL.txt
                  (NASA/GSFC/Arizona State University, public domain), shrunk to 112px
tests/run.js      tests: make test (or node tests/run.js)
Makefile          make: the build steps a change needs (see Building)
tools/build-sounds.py  rebuilds sounds/ from the source packs (not needed to run the game)
tools/bump-version.py  bumps the ?v= version, once per commit (make runs it)
tools/make-icons.py    draws icons/ (not needed to run the game)
tools/make-moon.py     paints img/moon.png from tools/moon-photo.jpg; needs Pillow (make moon; not needed to run the game)
```

The scripts in `js/` (and `sounds/sounds.js`) load in that order as classic `<script>` tags and share one global, `window.TenK`.
