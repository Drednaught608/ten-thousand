/*
 * Ten Thousand: UI wiring.
 * Renders the state from TenK.Game, handles input, drives CPU turns and
 * saves after every change so a game can be resumed after closing the tab.
 */
(function (TenK) {
  'use strict';

  var S = TenK.Scoring, G = TenK.Game, Store = TenK.Storage, Dice = TenK.Dice, AI = TenK.AI, Sound = TenK.Sound;
  var MP = TenK.MP;   // Wi-Fi multiplayer (js/mp.js)
  var CPU_DELAY = { relaxed: 1400, normal: 900, fast: 420 };
  var cpuSpeed = 'normal';   // a setting for every game (Settings), not part of a game
  var fmt = G.fmt;

  var state = null;
  var animating = false;
  var logShownUpTo = null;   // while dice are in the air: how many log entries to show (no spoilers)
  var holding = false;       // the "Final round!" banner is up: nobody rolls until it's gone
  var holdTimer = null;
  var cpuTimer = null;
  var renderedRollId = null;
  var renderedKept = null;   // the dice the Set aside tray is showing
  var dieEls = [];
  var bannerTimer = null, toastTimer = null;

  function $(id) { return document.getElementById(id); }
  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function rng() {
    if (window.crypto && window.crypto.getRandomValues) {
      var a = new Uint32Array(1);
      window.crypto.getRandomValues(a);
      return a[0] / 4294967296;
    }
    return Math.random();
  }

  /** Whether the computer plays a seat: a computer player, or (Wi-Fi) standing in for someone away. */
  function isCpuSeat(i) { return MP.isCpuSeat(state, i); }
  function isHumanTurn() { return !!state && !state.over && !isCpuSeat(state.current); }
  /** In a multiplayer game, whether the player whose turn it is plays on this device. */
  function myTurn() { return !state || !state.mp || MP.ownerOf(state, state.current) === MP.me(); }
  function canInteract() {
    return isHumanTurn() && myTurn() && !animating && !holding && !(MP.isGuest() && !MP.connected());
  }
  function dialogOpen() { return !!document.querySelector('dialog[open]'); }

  // ---------------------------------------------------------------- persistence
  /*
   * Saving and loading. The rules that keep a reload (or a second tab) from changing a game:
   *
   *  - Every change is saved the moment it's made, before it's shown. A roll is saved before
   *    the dice start tumbling, so reloading mid-roll shows the same dice. A bust is saved as a
   *    bust; the turn's points stay lost. The computer's choice is worked out from the saved
   *    dice, so it makes the same move after a reload. Nothing random happens on loading.
   *  - The save in storage is the one true game. Each save gets a new stamp, and before anything
   *    happens (a roll, bank, die pick, computer move) the tab checks the saved stamp is still
   *    the one it wrote or loaded. If not, another tab (or this page before the back/forward
   *    cache restored it) has moved the game on, so this tab picks that up and drops the action.
   *    Other tabs also pick up a change straight away through the "storage" event.
   *  - A finished game goes into the records once: records are keyed by the game's id.
   *  - Starting a new game, or a rematch, cancels anything still pending from the old one (the
   *    end of a roll animation, the computer's next move, the final-round pause).
   */
  var epoch = 0;          // goes up whenever the game is replaced; pending callbacks check it
  var saveOk = true;      // false when this tab's saves aren't landing (storage blocked or full)

  function persist() {
    if (!state) return;
    state.stamp = Date.now().toString(36) + '.' + Math.floor(rng() * 2176782336).toString(36);
    // A multiplayer game is saved by js/mp.js instead (the host after every move, and each guest keeps
    // a copy), apart from your own game on this device, which waits untouched for you to leave.
    if (state.mp) return;
    // Saving is silent. The only time it says anything is if saving stops working partway
    // through a game (storage full, say): one message then, not one per move.
    var ok = Store.saveSession(state);
    if (!ok && saveOk) toast('Your game couldn’t be saved, so it won’t be here after a reload.');
    saveOk = ok;
  }

  /**
   * Make sure this tab is still looking at the latest game before acting. Returns true when it
   * wasn't: the newer saved game has been picked up instead, and whatever was about to happen
   * should be dropped, because it was asked for on an old copy.
   */
  function syncFromSave() {
    if (!saveOk) return false;   // our own saves aren't landing: don't swap our game for an old one
    if (state && state.mp) return false;   // a multiplayer game isn't shared between tabs
    var saved = Store.loadSession();
    if (!G.supersedes(saved, state)) return false;
    try { G.repair(saved); } catch (e) { return false; }
    adopt(saved);
    return true;
  }

  /** Switch to a game saved elsewhere, as it stands, without replaying anything. */
  function adopt(st) {
    resetPlay();
    state = st;
    recordIfOver();
    if ($('dlg-over').open) $('dlg-over').close();   // a results screen for a game that's moved on
    render();
    scheduleCpu();
  }

  /** Cancel everything still pending from the game on screen (it's being replaced). */
  function resetPlay() {
    epoch++;
    clearTimeout(cpuTimer);
    cpuTimer = null;
    clearTimeout(holdTimer);
    animating = false;
    holding = false;
    logShownUpTo = null;
    renderedRollId = null;
  }

  /** A finished game goes into the records once (they're keyed by game id, so never twice). */
  function recordIfOver() {
    if (!state || !state.over || state.recorded) return false;
    if (!state.rigged) Store.addGame(G.summary(state));
    state.recorded = true;
    return true;
  }

  // ---------------------------------------------------------------- feedback

  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  /** Flash a banner over the table. `sub` adds a smaller second line, `ms` how long it stays. */
  function banner(text, kind, sub, ms) {
    var b = $('table-banner');
    b.textContent = text;
    if (sub) b.appendChild(h('span', 'banner-sub', sub));
    b.className = 'table-banner ' + kind;
    void b.offsetWidth;
    b.classList.add('show');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () { b.classList.remove('show'); }, ms || 1700);
  }

  // The bust banner is part of the turn state: it stays up for the whole bust
  // phase (including after a reload) and clears once the dice are passed.
  function renderBanner() {
    var b = $('table-banner');
    var busted = !!state && !state.over && state.turn.phase === 'bust' && !animating;
    var showing = b.classList.contains('bust') && b.classList.contains('show');
    if (busted && !showing) {
      clearTimeout(bannerTimer);
      b.textContent = 'Bust!';
      b.className = 'table-banner bust';
      void b.offsetWidth;
      b.classList.add('show');
    } else if (!busted && b.classList.contains('bust')) {
      b.className = 'table-banner';
    }
  }

  // ---------------------------------------------------------------- rendering

  function render(opts) {
    opts = opts || {};
    renderScoreboard();
    var duration = renderTable(!!opts.animate);
    renderTurnInfo();
    renderKept();
    renderControls();
    if (TenK.Dev && TenK.Dev.renderRigs) TenK.Dev.renderRigs();   // the dev roll buttons (?dev)
    renderLog();
    renderBanner();
    renderWifi();
    updateFit();
    return duration;
  }

  /**
   * When the whole game fits on the screen there's nothing to scroll, so scrolling and the
   * rubber-band bounce are switched off (html.fits-screen in the CSS): a swipe on a phone
   * never drags the page around. A screen too short for the game scrolls as normal.
   */
  function updateFit() {
    var root = document.documentElement;
    root.classList.toggle('fits-screen', root.scrollHeight <= measureScreen() + 1);
  }

  /*
   * The screen's real height. On a phone the game is exactly one screen tall, the dice table
   * stretching to fill whatever room is left (css: --app-height), so it has to be right. CSS's
   * own screen height (100vh, 100dvh) can be wrong in the installed iPhone app: drawn under the
   * status bar (the dark themes' "black-translucent" mode), iOS can report the screen short by
   * the status bar's height, typically on the first launch after it's added to the home screen,
   * leaving an empty strip under the game. So it's measured here instead, and measured again
   * whenever it could change (resizing, turning, coming back to the app, switching themes).
   */
  var appHeight = 0, insetProbe = null;

  /** The height of the status bar's safe area (0 outside the installed app). */
  function safeTop() {
    if (!insetProbe) {
      insetProbe = document.createElement('div');
      insetProbe.setAttribute('aria-hidden', 'true');
      insetProbe.style.cssText = 'position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;height:env(safe-area-inset-top,0px)';
      document.body.appendChild(insetProbe);
    }
    return insetProbe.offsetHeight;
  }

  function screenHeight() {
    var h = window.innerHeight;
    // Only the installed iPhone app (navigator.standalone is Apple's) in translucent mode,
    // upright: there the page covers the whole screen, so the screen's height is the page's.
    // When the reported height is short by about the status bar's height, use the screen's.
    if (window.navigator.standalone === true && window.innerWidth < h && window.screen) {
      var meta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
      if (meta && meta.getAttribute('content') === 'black-translucent') {
        var full = window.screen.height, top = safeTop();
        if (full > h && top > 0 && full - h <= top + 2) h = full;
      }
    }
    return h;
  }

  function measureScreen() {
    var h = screenHeight();
    if (h !== appHeight) {
      appHeight = h;
      document.documentElement.style.setProperty('--app-height', h + 'px');
    }
    return h;
  }

  /*
   * Scores that roll up: when a player's score goes up (they bank), it
   * ticks up to the new value instead of jumping, quickly at first and settling at the end.
   * Going down (a new game) it just changes. Each score is followed by a
   * key, not its element, since the scoreboard is rebuilt on every render: a roll-up carries on
   * into the new element from wherever it had got to. With reduced motion turned on, numbers
   * just change.
   */
  var tallies = {};
  var reduceMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  /** Show `value` in `el`, rolling up to it from what the number under `key` last showed. */
  function tally(key, el, value, onStep) {
    var t = tallies[key];
    if (!t) t = tallies[key] = { shown: value, to: value, raf: null };
    t.el = el; t.onStep = onStep;
    if (value !== t.to) {
      if (value > t.shown && !reduceMotion.matches && !document.hidden) {
        t.from = t.shown; t.to = value; t.start = performance.now();
        // Longer for bigger jumps, but never long enough to wait on.
        t.dur = Math.min(900, 350 + Math.sqrt(value - t.from) * 9);
      } else {
        t.to = t.shown = value;
      }
    }
    showTally(t);
    if (t.shown !== t.to && !t.raf) t.raf = requestAnimationFrame(function step(now) {
      var p = Math.min(1, (now - t.start) / t.dur);
      var e = 1 - Math.pow(1 - p, 3);                  // ease out: fast, then settling
      t.shown = p >= 1 ? t.to : Math.round(t.from + (t.to - t.from) * e);
      showTally(t);
      t.raf = t.shown === t.to ? null : requestAnimationFrame(step);
    });
  }

  function showTally(t) {
    t.el.textContent = fmt(t.shown);
    if (t.onStep) t.onStep(t.shown);
  }

  function renderScoreboard() {
    var sb = $('scoreboard');
    sb.innerHTML = '';
    if (!state) { $('target-info').textContent = 'No game in progress.'; return; }

    $('target-info').textContent = targetText();

    var max = 0;
    state.players.forEach(function (p) { if (p.score > max) max = p.score; });

    state.players.forEach(function (p, i) {
      var li = h('li', 'player');
      if (!state.over && i === state.current) li.classList.add('current');
      if (state.over && state.winners.indexOf(i) >= 0) li.classList.add('winner');
      if (!state.over && p.score === max && max > 0) li.classList.add('leader');

      var top = h('div', 'player-top');
      var name = h('span', 'player-name', p.name);
      if (p.cpu || MP.isStandIn(state, i)) name.appendChild(h('span', 'badge', 'CPU'));
      // Wi-Fi: which players are on this phone, and who's away (the app's in the background).
      if (state.mp) {
        var owner = MP.ownerOf(state, i);
        if (owner && owner === MP.me() && state.mp.owners.some(function (o) { return o && o !== owner; })) {
          name.appendChild(h('span', 'badge you-badge', 'You'));
        }
        if (owner && MP.presence()[owner] === 'away' && owner !== MP.me()) {
          li.classList.add('away');
          name.appendChild(h('span', 'badge away-badge', 'away'));
        }
      }
      top.appendChild(name);
      var score = h('span', 'player-score');
      top.appendChild(score);
      li.appendChild(top);

      var bar = h('div', 'bar');
      var fill = h('div', 'bar-fill');
      bar.appendChild(fill);
      li.appendChild(bar);
      // The score and its bar roll up together.
      tally('score' + i, score, p.score, function (v) {
        fill.style.width = Math.min(100, (v / state.target) * 100) + '%';
      });

      var notes = [];
      if (!p.onBoard) notes.push('Not on the board yet');
      if (state.finalRound) {
        if (state.finalRound.trigger === i) notes.push('Reached ' + fmt(state.target));
        else if (state.finalRound.remaining.indexOf(i) >= 0) notes.push('Final turn pending');
        else if (!state.over) notes.push('Done');
      }
      notes.push(p.turns + (p.turns === 1 ? ' turn' : ' turns'));
      if (p.busts) notes.push(p.busts + (p.busts === 1 ? ' bust' : ' busts'));
      li.appendChild(h('div', 'player-notes', notes.join(' · ')));
      sb.appendChild(li);
    });
  }

  function targetText() {
    if (!state) return 'No game in progress.';
    return 'First to ' + fmt(state.target) + ' · ' +
      (state.entry ? fmt(state.entry) + ' to get on the board' : 'no opening minimum');
  }

  function emptyTableMessage() {
    if (!state) return 'Start a new game to play.';
    if (state.over) return 'Game over.';
    var p = G.current(state);
    return p.cpu ? p.name + ' is about to roll…' : p.name + ', roll the dice!';
  }

  function renderTable(animate) {
    var table = $('table');
    var empty = $('table-empty');
    var t = state ? state.turn : null;
    var duration = 0;

    if (!t || !t.dice.length) {
      if (renderedRollId !== 'empty') {
        table.innerHTML = '';
        dieEls = [];
        renderedRollId = 'empty';
      }
      table.classList.remove('invalid', 'busted');
      empty.textContent = emptyTableMessage();
      empty.hidden = holding;   // the "Final round!" banner has the table to itself
      return 0;
    }
    empty.hidden = true;

    if (renderedRollId !== t.rollId) {
      table.innerHTML = '';
      dieEls = t.dice.map(function (v, i) {
        var d = Dice.create(v, i, t.rollId);
        d.addEventListener('click', onDieClick);
        table.appendChild(d);
        return d;
      });
      renderedRollId = t.rollId;
      if (animate) duration = Dice.roll(dieEls, t.dice);
    }

    var sel = G.selection(state);
    var live = t.phase === 'rolled' && !animating;
    var mask = live ? S.scoringMask(t.dice) : null;
    var interactive = live && canInteract();
    dieEls.forEach(function (d, i) {
      var on = t.selected.indexOf(i) >= 0;
      d.classList.toggle('selected', on);
      d.setAttribute('aria-pressed', on ? 'true' : 'false');
      // Screen readers only hear the face once the die has landed.
      d.setAttribute('aria-label', 'Die ' + (i + 1) + (animating ? ', rolling' : ' showing ' + t.dice[i]));
      d.classList.toggle('dead', !!mask && !mask[i]);
      d.classList.toggle('locked', !interactive);
      d.tabIndex = interactive ? 0 : -1;
    });
    table.classList.toggle('invalid', live && !sel.valid && !sel.empty);
    table.classList.toggle('busted', t.phase === 'bust' && !animating);
    table.classList.toggle('cpu', !!state && !state.over && G.current(state).cpu);
    return duration;
  }

  function renderTurnInfo() {
    var tp = $('turn-points'), sp = $('sel-points'), bt = $('bank-total'), status = $('status');
    if (!state) {
      tp.textContent = sp.textContent = bt.textContent = '0';
      status.textContent = 'Welcome! Start a new game to play.';
      status.className = 'status';
      return;
    }
    var t = state.turn, p = G.current(state);
    var sel = G.selection(state);
    var k = G.keep(state);          // what Roll / Bank would set aside (all scoring dice when nothing is picked)
    var settled = !animating;

    tp.textContent = fmt(t.points);
    $('sel-label').textContent = (t.phase === 'rolled' && settled && k.auto) ? 'All scoring' : 'Selected';
    if (t.phase === 'rolled' && settled) {
      sp.textContent = k.valid ? fmt(k.score) : '0';   // an invalid selection shows a red 0
      sp.parentNode.classList.toggle('bad', !k.valid);
    } else {
      sp.textContent = '0';
      sp.parentNode.classList.remove('bad');
    }
    bt.textContent = fmt(t.points + (settled && k.valid ? k.score : 0));

    // On a bust the turn's points are gone: strike them out and show nothing to bank.
    var busted = t.phase === 'bust' && settled;
    tp.parentNode.classList.toggle('lost', busted && t.points > 0);
    bt.parentNode.classList.toggle('bad', busted);
    if (busted) bt.textContent = '0';

    var cls = 'status';
    var msg;
    var who = p.name;
    var prefix = state.finalRound && !state.over ? 'Final round: ' : '';
    var cpu = isCpuSeat(state.current);
    var elsewhere = !cpu && !myTurn();   // Wi-Fi: someone else's turn, on their phone
    var wait = waitingText();

    if (state.over) {
      var names = state.winners.map(function (i) { return state.players[i].name; });
      if (state.players.length === 1) msg = names[0] + ' reached ' + fmt(state.target) + ' in ' + state.players[0].turns + (state.players[0].turns === 1 ? ' turn!' : ' turns!');
      else msg = G.winsText(names) + ' with ' + fmt(state.players[state.winners[0]].score) + '!';
      cls += ' win';
    } else if (holding) {
      msg = 'Final round! Everyone else gets one more turn.';
    } else if (animating) {
      msg = who + ' is rolling…';
    } else if (wait) {
      msg = wait;
      cls += ' waiting';
    } else if (t.phase === 'ready') {
      msg = prefix + (cpu || elsewhere ? who + ' is up.' : G.possessive(who) + ' turn. Roll the dice!');
    } else if (t.phase === 'bust') {
      msg = 'Bust! No scoring dice' + (t.points ? ', so ' + fmt(t.points) + ' points are lost.' : '.') +
        (cpu || elsewhere ? '' : ' Pass the dice.');
      cls += ' bad';
    } else if (cpu) {
      msg = prefix + who + ' is thinking…';
    } else if (elsewhere) {
      msg = prefix + who + ' is picking dice…';
    } else if (sel.empty && G.allPointers(state)) {
      msg = prefix + 'All pointers! Roll all six again' +
        (G.bankInfo(state).ok ? ' or bank ' + fmt(t.points + k.score) : '') + '.';
      cls += ' pointers';
    } else if (sel.empty) {
      msg = prefix + 'Roll to keep every scoring die, or pick dice to keep.';
    } else if (!sel.valid) {
      msg = 'That selection includes dice that don’t score.';
      cls += ' bad';
    } else {
      var left = G.nextRollCount(state);
      var rollText = left === 6 && t.dice.length === t.selected.length ? 'all six again' : left + (left === 1 ? ' die' : ' dice');
      msg = G.bankInfo(state).ok
        ? 'Bank ' + fmt(t.points + sel.score) + ', or roll ' + rollText + '.'
        : 'Roll ' + rollText + ' to keep building your turn.';
    }
    status.textContent = msg;
    status.className = cls;
  }

  /**
   * The Set aside tray. It only changes when a roll moves dice into it (or a new turn empties
   * it), so it's left alone otherwise: selecting dice doesn't redraw or flash it, and only the
   * newly added dice pop in.
   */
  function renderKept() {
    var k = $('kept');
    var t = state ? state.turn : null;
    var kept = t ? t.kept.slice() : [];
    var prev = renderedKept;
    if (prev && prev.length === kept.length && prev.every(function (v, i) { return v === kept[i]; })) return;
    renderedKept = kept;

    if (!kept.length) {
      k.innerHTML = '';
      k.appendChild(h('span', 'muted small-text help-text', 'Dice you set aside appear here.'));
      return;
    }
    var grew = prev && prev.length < kept.length && prev.every(function (v, i) { return v === kept[i]; });
    if (!grew || !prev.length) k.innerHTML = '';
    kept.forEach(function (v, i) {
      if (grew && i < prev.length) return;          // already showing
      var m = Dice.mini(v);
      if (!grew && prev !== null && prev.length) m.classList.add('still');
      k.appendChild(m);
    });
  }

  function renderControls() {
    var roll = $('btn-roll'), bank = $('btn-bank'), hint = $('hint');
    hint.textContent = '';
    if (!state) {
      roll.textContent = 'New game';
      roll.disabled = false;
      bank.textContent = 'Bank';
      bank.disabled = true;
      return;
    }
    var t = state.turn;
    var human = canInteract();

    // While the dice are in the air the buttons keep the labels they had before the throw:
    // "Bank 650" or "Pass the dice" would give the result away before the table shows it.
    if (animating) {
      roll.disabled = bank.disabled = true;
      return;
    }

    if (state.over) {
      // The game's finished: Roll starts the next one, and Bank becomes Results, to bring the
      // results back up after they've been closed.
      roll.textContent = 'New game';
      roll.disabled = false;
      bank.textContent = 'Results';
      bank.disabled = false;
      return;
    }
    if (t.phase === 'bust') {
      roll.textContent = 'Pass the dice';
      roll.disabled = !human;
    } else if (t.phase === 'ready') {
      roll.textContent = 'Roll 6 dice';
      roll.disabled = !human;
    } else {
      var k = G.keep(state);
      var left = G.nextRollCount(state);
      if (!k.valid) roll.textContent = 'Keep & roll';
      else if (k.indices.length === t.dice.length) roll.textContent = 'Keep all & roll 6';
      else roll.textContent = (k.auto ? 'Keep scoring & roll ' : 'Keep & roll ') + left;
      roll.disabled = !human || !G.canRoll(state);
    }

    var info = G.bankInfo(state);
    bank.textContent = (t.phase === 'rolled' && info.total) ? 'Bank ' + fmt(info.total) : 'Bank';
    bank.disabled = !human || !info.ok;

    if (human && t.phase === 'rolled' && !info.ok && info.reason) {
      hint.textContent = info.reason;
    }
  }

  /** The game log: the side panel, and the popup phones open from the menu (while it's open). */
  function renderLog() {
    fillLog($('log'));
    if ($('dlg-log').open) fillLog($('log-full'));
  }

  function fillLog(ol) {
    ol.innerHTML = '';
    if (!state) return;
    // While the dice are still tumbling, leave out what the roll itself logged (a bust) so the
    // log doesn't give the result away before the table shows it.
    var count = animating && logShownUpTo != null ? Math.min(logShownUpTo, state.log.length) : state.log.length;
    for (var i = count - 1; i >= 0; i--) {
      var e = state.log[i];
      var li = h('li', 'log-' + (e.kind || 'plain'), e.text);
      if (e.detail) li.appendChild(h('span', 'log-detail', e.detail));
      ol.appendChild(li);
    }
  }

  // ---------------------------------------------------------------- actions

  /*
   * Every change to a game is a move, made in two parts:
   *
   *  - applyMove(move) changes the game by the rules (TenK.Game) and returns what happened (an
   *    "event"), or null if the move isn't allowed right now. Nothing on screen changes.
   *  - present(event) shows it: the dice tumbling, sounds, banners, the score toast, saving, the
   *    results screen, and the computer's next move.
   *
   * Played on one device the two always go together (move() below). Kept apart so that in a
   * multiplayer game the device running the game can apply a move and send the event to the others,
   * whose screens then present it exactly as if it had happened there. Events are plain data.
   *
   * Moves: { type: 'roll', faces? } (faces: dev mode's chosen dice), { type: 'bank' },
   * { type: 'pass' } (after a bust), { type: 'toggle', i } (pick or unpick a die),
   * { type: 'select', sel } (the computer's whole choice at once).
   */
  function applyMove(m) {
    if (!state || state.over) return null;
    if (m.type === 'roll') {
      if (!G.canRoll(state)) return null;
      var logBefore = state.log.length;
      var n = G.nextRollCount(state);
      // In dev mode (?dev) the faces can be chosen: from a dev roll button under the controls,
      // or else whatever the dev menu has set for the next roll.
      var faces = m.faces ? m.faces.slice(0, n) : TenK.Dev ? TenK.Dev.takeRoll(n) : null;
      var res = G.roll(state, faces ? riggedRng(faces) : rng);
      if (!res) return null;
      if (faces) state.rigged = true;   // a dev game: kept out of the records
      return { type: 'roll', res: res, logBefore: logBefore };
    }
    if (m.type === 'bank') {
      var banked = G.bank(state);
      return banked ? { type: 'bank', res: banked } : null;
    }
    if (m.type === 'pass') return G.endBust(state) ? { type: 'pass' } : null;
    if (m.type === 'toggle') return G.toggle(state, m.i) ? { type: 'select' } : null;
    if (m.type === 'select') { G.setSelection(state, m.sel); return { type: 'select' }; }
    return null;
  }

  /** Show a move that's been applied (see applyMove). */
  function present(ev) {
    if (ev.type === 'roll') presentRoll(ev);
    else if (ev.type === 'bank') presentBank(ev.res);
    else if (ev.type === 'pass') presentPass();
    else if (ev.type === 'select') { persist(); render(); }
  }

  /**
   * Apply a move and show it. Returns false when it wasn't allowed. In a multiplayer game a guest sends
   * it to the host instead, which plays it and sends the result back (see receiveUpdate); the
   * host sends every move it plays to the guests.
   */
  var sentMove = false, sentTimer = null;
  function move(m) {
    if (state && state.mp && MP.isGuest()) {
      if (sentMove) return false;   // one at a time: the next waits for the host's answer
      if (!MP.sendMove(m)) return false;
      sentMove = true;
      clearTimeout(sentTimer);
      sentTimer = setTimeout(function () { sentMove = false; }, 2500);   // no answer: let them try again
      return true;
    }
    var ev = applyMove(m);
    if (!ev) return false;
    present(ev);
    if (state.mp && MP.isHost()) MP.broadcast(state, ev);
    return true;
  }

  /**
   * Roll the dice (keeping the selected or scoring ones first). `forced`: dev mode's chosen
   * faces from a dev roll button.
   */
  function doRoll(forced) { move({ type: 'roll', faces: forced }); }

  function presentRoll(ev) {
    var res = ev.res;
    logShownUpTo = ev.logBefore;   // the log waits for the dice to land: no spoilers
    Sound.play('roll-' + state.turn.dice.length);
    persist();          // saved before the dice even start moving: a reload shows these same dice
    animating = true;
    var duration = render({ animate: true });
    var myEpoch = epoch;
    setTimeout(function () {
      if (myEpoch !== epoch) return;   // the game was replaced while the dice were in the air
      animating = false;
      logShownUpTo = null;
      settlePresses();   // the buttons just got new labels (or became "Pass the dice")
      render();
      // The bust banner itself comes from render(), so it also survives a reload.
      if (res.bust) Sound.play('bust');
      else celebrate(state.turn.dice, res.allPointers);
      scheduleCpu();
      drainRemote();   // a Wi-Fi guest: the next move from the host, if it came while the dice rolled
    }, duration);
  }

  /** An rng that gives the chosen faces in order (null for a random die), then random values. */
  function riggedRng(faces) {
    var i = 0;
    return function () {
      var f = faces[i++];
      return f >= 1 && f <= 6 ? (f - 0.5) / 6 : rng();
    };
  }

  /**
   * The banner and sound for a roll that scored, biggest first. Six of a kind and a straight
   * always use all six dice, so they replace "All pointers!". Otherwise all pointers wins, and
   * three 1s or another three of a kind only get their chime when the roll isn't all pointers.
   */
  function celebrate(dice, allPointers) {
    var combo = comboSound(dice);
    if (combo === 'six-kind') {
      banner('Ten Thousand!', 'jackpot', 'Six of a kind', 2800);   // the game's namesake roll
      Sound.play('six-kind');
    } else if (combo === 'straight') {
      banner('Straight!', 'straight', fmt(S.STRAIGHT), 2000);
      Sound.play('straight');
    } else if (allPointers) {
      banner('All pointers!', 'pointers');
      Sound.play('pointers');
    } else if (combo) {
      Sound.play(combo);
      showKinds(dice);
    }
  }

  /**
   * Three (or more) of a kind on a roll that isn't all pointers: the group's dice glow for a
   * moment and their score floats up off them. Three 1s glow brighter, with a bigger number.
   */
  function showKinds(dice) {
    var counts = [0, 0, 0, 0, 0, 0, 0];
    dice.forEach(function (v) { counts[v]++; });
    for (var face = 1; face <= 6; face++) {
      if (counts[face] < 3) continue;
      var idx = [];
      dice.forEach(function (v, i) { if (v === face) idx.push(i); });
      var els = idx.map(function (i) { return dieEls[i]; }).filter(Boolean);
      if (!els.length) continue;
      var ones = face === 1;
      els.forEach(function (d) {
        d.classList.remove('combo', 'ones');
        void d.offsetWidth;                       // restart the animation
        d.classList.add('combo');
        if (ones) d.classList.add('ones');
      });
      setTimeout(function (els) {
        els.forEach(function (d) { d.classList.remove('combo', 'ones'); });
      }, 1400, els);
      var vals = idx.map(function () { return face; });
      scorePop(els, '+' + fmt(S.score(vals)), ones);
    }
  }

  /** A score that floats up from the middle of some dice and fades out. */
  function scorePop(els, text, big) {
    var wrap = document.querySelector('.table-wrap');
    var wr = wrap.getBoundingClientRect(), x = 0, y = 0;
    els.forEach(function (d) {
      var r = d.getBoundingClientRect();
      x += r.left + r.width / 2;
      y += r.top + r.height / 2;
    });
    var pop = h('div', 'score-pop' + (big ? ' big' : ''), text);
    pop.setAttribute('aria-hidden', 'true');
    pop.style.left = (x / els.length - wr.left) + 'px';
    pop.style.top = (y / els.length - wr.top) + 'px';
    wrap.appendChild(pop);
    setTimeout(function () { if (pop.parentNode) pop.parentNode.removeChild(pop); }, 1500);
  }

  /**
   * The best combination a roll turned up: six of a kind (10,000), a straight,
   * three or more 1s (1,000), or three or more of another face. Null when there's none.
   */
  function comboSound(dice) {
    var c = [0, 0, 0, 0, 0, 0, 0];
    dice.forEach(function (v) { c[v]++; });
    var most = Math.max.apply(null, c.slice(2));
    if (c[1] >= 6 || most >= 6) return 'six-kind';
    if (dice.length === 6 && c.slice(1).every(function (n) { return n === 1; })) return 'straight';
    if (c[1] >= 3) return 'three-ones';
    if (most >= 3) return 'three-kind';
    return null;
  }

  function doBank() { move({ type: 'bank' }); }

  function presentBank(res) {
    toast(res.player + ' banked ' + fmt(res.banked) + '.');
    if (!state.over) Sound.play('pass');
    if (res.finalTriggered && !state.over) holdForBanner('Final round!', 'final', 1900);
    afterTurnChange();
  }

  /**
   * Show a banner and pause the game until it's gone: no rolling (for people or the computer)
   * and the next player's "roll the dice" prompt waits, so nobody plays under the banner.
   */
  function holdForBanner(text, kind, ms) {
    holding = true;
    banner(text, kind, null, ms);
    clearTimeout(holdTimer);
    holdTimer = setTimeout(function () {
      holding = false;
      render();
      scheduleCpu();
      drainRemote();
    }, ms);
  }

  /*
   * The Roll and Bank buttons change their job as the game goes: Roll becomes "Pass the dice" after
   * a bust, the next player's Roll after a pass or a bank, and both get new labels when a throw
   * lands. A quick second click meant for the old button would otherwise land on the new one (a
   * double-click on "Pass the dice" used to roll for the next player).
   *
   * So a press counts from when it began (the button pressed down, not the click at the end): one
   * that began before the buttons changed, or just after, is the tail of a double-click or a tap
   * meant for the old button, and is ignored. Anything later is a real press, however quick, since
   * by then the new label is showing. A finger's double-tap is slower than a mouse's
   * double-click, so taps get a little longer.
   */
  var SETTLE_MOUSE = 150, SETTLE_TOUCH = 250;   // ms after the buttons change
  var buttonsChanged = -Infinity;               // performance.now() time they last changed
  var pressDown = null;                         // the last press on Roll or Bank: { el, at, touch }
  function settlePresses() { buttonsChanged = performance.now(); }
  function notePressDown(e) {
    pressDown = { el: e.currentTarget, at: performance.now(), touch: e.pointerType !== 'mouse' };
  }
  function pressIgnored(e) {
    var now = performance.now(), began = now, touch = false;
    // A click (mouse, finger or pen) began when its button went down. Keys and keyboard clicks
    // (Enter or Space on a focused button) have no press-down: they count from now.
    if (e && e.type === 'click' && pressDown && pressDown.el === e.currentTarget && now - pressDown.at < 2000) {
      began = pressDown.at;
      touch = pressDown.touch;
    }
    return began < buttonsChanged + (touch ? SETTLE_TOUCH : SETTLE_MOUSE);
  }

  function doEndBust() { move({ type: 'pass' }); }

  function presentPass() {
    if (!state.over) Sound.play('pass');
    afterTurnChange();
  }

  function afterTurnChange() {
    recordIfOver();
    persist();
    settlePresses();   // the buttons now belong to the next player
    render();
    if (state.over) showGameOver();
    else scheduleCpu();
  }

  function onRoll(e) {
    if (pressIgnored(e)) return;
    if (syncFromSave()) return;   // another tab moved the game on: show that instead
    if (!state) { openNewGame(); return; }
    if (state.over) { openNewGame(); return; }   // set up with the same players and settings filled in
    if (!canInteract()) return;
    if (state.turn.phase === 'bust') doEndBust();
    else doRoll();
  }

  /** Dev mode: roll these faces right now, as if Roll had been pressed. */
  function canRig() {
    return !!state && !state.over && canInteract() && state.turn.phase !== 'bust' && G.canRoll(state);
  }
  function onRigRoll(faces) {
    if (syncFromSave()) return;
    if (canRig()) doRoll(faces);
  }

  function onBank(e) {
    if (pressIgnored(e)) return;
    if (syncFromSave()) return;
    if (state && state.over) { showGameOver(true); return; }   // the Results button
    if (!canInteract()) return;
    doBank();
  }

  function onDieClick(e) {
    toggleDie(Number(e.currentTarget.dataset.index));
  }

  function toggleDie(i) {
    if (syncFromSave()) return;
    if (canInteract()) move({ type: 'toggle', i: i });
  }

  // ---------------------------------------------------------------- CPU

  function sameSet(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  function scheduleCpu(delay) {
    clearTimeout(cpuTimer);
    cpuTimer = null;
    if (!state || state.over || animating || holding || !isCpuSeat(state.current)) return;
    if (MP.isGuest()) return;   // in a multiplayer game the host's device plays the computer's turns
    var d = delay != null ? delay : (CPU_DELAY[cpuSpeed] || CPU_DELAY.normal);
    cpuTimer = setTimeout(cpuStep, d);
  }

  function cpuStep() {
    cpuTimer = null;
    if (!state || state.over || animating || holding || !isCpuSeat(state.current)) return;
    if (MP.isGuest()) return;
    // Paused while the page isn't on screen (another tab, the phone's home screen): the computer
    // carries on when you come back, so you never miss its turn. It also means two open tabs
    // can't both play the computer's turn.
    if (document.hidden) return;
    if ($('dlg-new').open || $('dlg-dev').open || $('dlg-lobby').open) { scheduleCpu(); return; }  // pause while a setup dialog is open
    if (syncFromSave()) return;
    var t = state.turn;
    if (t.phase === 'ready') { doRoll(); return; }
    if (t.phase === 'bust') { doEndBust(); return; }
    if (t.phase === 'rolled') {
      var d = AI.decide(state);
      var wanted = d.selected.slice().sort(function (a, b) { return a - b; });
      if (!sameSet(wanted, t.selected)) {
        move({ type: 'select', sel: wanted });   // show the choice first, act on the next step
        scheduleCpu();
        return;
      }
      if (d.action === 'bank' && G.bankInfo(state).ok) doBank();
      else doRoll();
    }
  }

  // ---------------------------------------------------------------- new game dialog

  // Names for computer players: one each for the most there can be (six). Picks avoid names
  // already used in the other boxes.
  var CPU_NAMES = ['Earl', 'Rick', 'June', 'Opal', 'Gus', 'Edna'];
  // The longer list earlier versions picked from. A saved setup can still hold one of these;
  // it's recognised as a made-up name (not one someone typed), so it goes back to being a hint
  // and is swapped for one of the names above.
  var OLD_CPU_NAMES = [
    'Ada', 'Bea', 'Bruno', 'Cleo', 'Clyde', 'Dot', 'Faye', 'Floyd', 'Gwen', 'Hank', 'Hazel',
    'Ike', 'Ivy', 'Kit', 'Lola', 'Lou', 'Mabel', 'Milo', 'Moe', 'Ned', 'Nell', 'Otis', 'Pip',
    'Quinn', 'Rita', 'Rosie', 'Ruby', 'Sal', 'Stan', 'Tess', 'Vera', 'Vern', 'Walt', 'Wren', 'Zeke'
  ];

  /**
   * Default name for the n-th of `total` people (players who aren't computers, named or not):
   * just "Player" when there's one, otherwise "Player 1", "Player 2"... in order, skipping
   * computers. Dev mode (?dev) uses "Dev" the same way.
   */
  function humanDefault(n, total) {
    var base = Store.devMode ? 'Dev' : 'Player';
    return total > 1 ? base + ' ' + n : base;
  }

  /** taken: lower-cased names to avoid. */
  function pickCpuName(taken) {
    var free = CPU_NAMES.filter(function (n) { return !taken[n.toLowerCase()]; });
    var pool = free.length ? free : CPU_NAMES;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function isPoolName(name) {
    var n = String(name || '').trim().toLowerCase();
    return CPU_NAMES.some(function (c) { return c.toLowerCase() === n; });
  }

  /**
   * A name the game made up rather than one someone typed: "Player 2", a computer's pooled
   * name, or in dev mode "Dev 2". Those go back to being hints in an empty box next time.
   */
  function isDefaultName(name) {
    var n = String(name || '').trim();
    if (!n) return true;
    // "Computer" / "You" were the defaults in earlier versions; treat saved ones as defaults too.
    if (/^player( \d+)?$/i.test(n) || /^computer( \d+)?$/i.test(n) || /^you$/i.test(n)) return true;
    if (Store.devMode && /^dev( \d+)?$/i.test(n)) return true;
    var lower = n.toLowerCase();
    return isPoolName(n) || OLD_CPU_NAMES.some(function (c) { return c.toLowerCase() === lower; });
  }

  function defaultSetup() {
    return {
      players: [{ name: '', cpu: false }, { name: pickCpuName({}), cpu: true }],
      target: 10000, entry: 750
    };
  }

  function currentSetup() {
    if (state) {
      return {
        players: state.players.map(function (p) { return { name: p.name, cpu: p.cpu }; }),
        target: state.target, entry: state.entry
      };
    }
    var saved = Store.loadSettings();
    return saved && Array.isArray(saved.players) && saved.players.length ? saved : defaultSetup();
  }

  /** Each row: the name typed in it ('' if blank), whether it's a computer, and its hint. */
  function readPlayerRows() {
    return Array.prototype.map.call(document.querySelectorAll('#ng-players .ng-row'), function (row) {
      var input = row.querySelector('input[type=text]');
      return { typed: input.value.trim(), cpu: row.querySelector('input[type=checkbox]').checked, hint: input.placeholder };
    });
  }

  /** Lower-cased names every other row will use (typed, or else its hint), except `except`'s. */
  function namesInOtherRows(except) {
    var taken = {};
    Array.prototype.forEach.call(document.querySelectorAll('#ng-players input[type=text]'), function (input) {
      var v = (input.value.trim() || input.placeholder).toLowerCase();
      if (input !== except && v) taken[v] = true;
    });
    return taken;
  }

  /**
   * The player rows of the New game popup. A name someone typed is kept in its box. Otherwise
   * the box is left empty and shows the name it will get as a grey hint: "Player" / "Player 1",
   * "Player 2"... for people (numbered among all the people, named or not; "Dev" in dev mode),
   * a name from the pool for a computer. Leaving a box empty uses its hint; ticking Computer
   * swaps the hint between the two kinds, and the people's numbers update as boxes change.
   *
   * `players` come either from a game or saved setup ({ name, cpu }: made-up names go back to
   * being hints) or from the rows already on screen ({ typed, cpu, hint }).
   */
  function buildPlayerRows(players, count) {
    var box = $('ng-players');
    box.innerHTML = '';
    var rows = [];
    for (var r = 0; r < count; r++) {
      var p = players[r] || { cpu: r > 0 };
      var name = String(p.name || '').trim();
      rows.push({
        typed: p.typed != null ? p.typed : (isDefaultName(name) ? '' : name),
        cpu: !!p.cpu,
        hint: p.hint || (p.cpu && isPoolName(name) ? name : '')
      });
    }

    // Computers keep their pooled name as the hint unless another row has it. (People's hints
    // are filled in by refreshPeopleHints below.)
    var taken = {};
    rows.forEach(function (p) { if (p.typed) taken[p.typed.toLowerCase()] = true; });
    rows.forEach(function (p) {
      if (!p.cpu) { p.hint = ''; return; }
      if (!isPoolName(p.hint) || taken[p.hint.toLowerCase()]) p.hint = pickCpuName(taken);
      taken[p.hint.toLowerCase()] = true;
    });

    rows.forEach(function (p, i) {
      var row = h('div', 'ng-row');
      // The number is also the handle for changing the turn order (see bindRowDrag): a pill
      // with a drag grip (six dots) beside the number.
      var num = h('button', 'ng-num');
      num.type = 'button';
      var grip = h('span', 'ng-grip');
      grip.setAttribute('aria-hidden', 'true');
      num.appendChild(grip);
      num.appendChild(h('span', 'ng-n', String(i + 1)));
      bindRowDrag(num, row);
      row.appendChild(num);
      var input = document.createElement('input');
      input.type = 'text';
      input.maxLength = 20;
      input.value = p.typed;
      input.placeholder = p.hint;
      input.setAttribute('aria-label', 'Player ' + (i + 1) + ' name');
      input.addEventListener('input', function () {
        refreshPeopleHints();          // typing or clearing a name renumbers the rest
        freeCpuHints(input);           // and a computer whose name was just typed here picks another
      });

      var lab = h('label', 'ng-cpu');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = p.cpu;
      cb.addEventListener('change', function () {
        if (cb.checked) input.placeholder = pickCpuName(namesInOtherRows(input));
        refreshPeopleHints();
      });
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(' Computer'));
      row.appendChild(input);
      row.appendChild(lab);
      box.appendChild(row);
    });
    box.classList.toggle('reorderable', count > 1);
    $('ng-order-hint').hidden = count < 2;
    renumberRows();
  }

  /** After the rows move: their numbers, labels and the people's "Player 1, 2..." hints. */
  function renumberRows() {
    var rows = document.querySelectorAll('#ng-players .ng-row');
    Array.prototype.forEach.call(rows, function (row, i) {
      var num = row.querySelector('.ng-num'), n = i + 1;
      num.querySelector('.ng-n').textContent = String(n);
      num.setAttribute('aria-label', rows.length > 1
        ? 'Player ' + n + ' of ' + rows.length + '. Drag, or use the up and down arrow keys, to change the turn order.'
        : 'Player 1');
      row.querySelector('input[type=text]').setAttribute('aria-label', 'Player ' + n + ' name');
    });
    refreshPeopleHints();
  }

  /**
   * Changing the turn order: drag a row by its number (mouse, finger or pen) above or below the
   * others, or focus the number and press the up and down arrow keys. While dragging, the row
   * follows the pointer and the others slide out of its way; it drops into the gap on release.
   */
  function bindRowDrag(handle, row, moved) {
    var drag = null;
    var after = moved || renumberRows;   // the new-game list renumbers; the Wi-Fi lobby shares the order

    // Slide the other rows from where they were to where they are now.
    function slideOthers(before) {
      Array.prototype.forEach.call(row.parentNode.children, function (r) {
        if (r === row || !before.has(r)) return;
        var dy = before.get(r) - r.getBoundingClientRect().top;
        if (!dy) return;
        r.style.transition = 'none';
        r.style.transform = 'translateY(' + dy + 'px)';
        r.getBoundingClientRect();   // (apply that before animating back to nothing)
        r.style.transition = '';
        r.style.transform = '';
      });
    }
    // Where the list starts on screen (rows' offsetTop counts from it: .ng-players is positioned).
    function listTop() { return row.parentNode.getBoundingClientRect().top + row.parentNode.clientTop; }
    function positions() {
      var m = new Map();
      Array.prototype.forEach.call(row.parentNode.children, function (r) { m.set(r, r.getBoundingClientRect().top); });
      return m;
    }

    handle.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || row.parentNode.children.length < 2) return;
      e.preventDefault();               // no text selection, and the page doesn't scroll under a finger
      handle.focus({ preventScroll: true });
      try { handle.setPointerCapture(e.pointerId); } catch (err) { /* older browsers: still works while over it */ }
      drag = { id: e.pointerId, startY: e.clientY, startTop: row.getBoundingClientRect().top };
      row.classList.add('dragging');
    });
    handle.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      // Where the row would be if it simply followed the pointer.
      var want = drag.startTop + (e.clientY - drag.startY);
      var mid = want + row.offsetHeight / 2;
      // Passing the middle of the row above or below swaps places with it (several, after a
      // quick flick). Rows are measured at their places in the list, not mid-slide. It's the
      // other row that moves: taking the dragged row out of the page, even for a moment, would
      // make the browser let go of the pointer and end the drag.
      var before = positions(), moved = false;
      for (;;) {
        var prev = row.previousElementSibling, next = row.nextElementSibling;
        if (prev && mid < prev.offsetTop + prev.offsetHeight / 2 + listTop()) {
          row.parentNode.insertBefore(prev, row.nextElementSibling);
        } else if (next && mid > next.offsetTop + next.offsetHeight / 2 + listTop()) {
          row.parentNode.insertBefore(next, row);
        } else break;
        moved = true;
      }
      if (moved) slideOthers(before);
      // Keep the row under the pointer, measured from its place in the list now.
      row.style.transform = 'none';
      var home = row.getBoundingClientRect().top;
      row.style.transform = 'translateY(' + (want - home) + 'px)';
    });
    function drop(e) {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      drag = null;
      row.classList.remove('dragging');
      row.style.transform = '';        // settles into its place (css transition)
      after();
    }
    handle.addEventListener('pointerup', drop);
    handle.addEventListener('pointercancel', drop);
    handle.addEventListener('lostpointercapture', drop);

    handle.addEventListener('keydown', function (e) {
      var up = e.key === 'ArrowUp', down = e.key === 'ArrowDown';
      if (!up && !down) return;
      e.preventDefault();
      var other = up ? row.previousElementSibling : row.nextElementSibling;
      if (!other) return;
      var before = positions();
      row.parentNode.insertBefore(row, up ? other : other.nextElementSibling);
      slideOthers(before);
      after();
      handle.focus();
    });
  }

  /**
   * Number the people (the rows that aren't computers) in order: "Player" when there's only
   * one, otherwise "Player 1", "Player 2"... A person with a typed name still takes their
   * number, so with "Michael" first, the next empty person box shows "Player 2". Computers
   * don't count. (A typed name's hint is what the box would show if it were cleared.)
   */
  function refreshPeopleHints() {
    var people = Array.prototype.filter.call(document.querySelectorAll('#ng-players .ng-row'), function (row) {
      return !row.querySelector('input[type=checkbox]').checked;
    }).map(function (row) { return row.querySelector('input[type=text]'); });
    people.forEach(function (input, k) { input.placeholder = humanDefault(k + 1, people.length); });
  }

  /**
   * A computer's hint that's the same as a name typed in another box (say "Gus" typed for a
   * person) swaps to a name nobody's using, so the two never clash. There are as many computer
   * names as players, so there's always one free.
   */
  function freeCpuHints(changed) {
    var typed = changed && changed.value.trim().toLowerCase();
    if (!typed) return;
    Array.prototype.forEach.call(document.querySelectorAll('#ng-players .ng-row'), function (row) {
      var input = row.querySelector('input[type=text]');
      if (input === changed || input.value.trim() || !row.querySelector('input[type=checkbox]').checked) return;
      if (input.placeholder.toLowerCase() === typed) input.placeholder = pickCpuName(namesInOtherRows(input));
    });
  }

  function selectValue(sel, value) {
    var v = String(value);
    var found = Array.prototype.some.call(sel.options, function (o) { return o.value === v; });
    if (found) sel.value = v;
  }

  function openNewGame() {
    var setup = currentSetup();
    $('ng-count').value = String(setup.players.length);
    selectValue($('ng-target'), setup.target);
    selectValue($('ng-entry'), setup.entry);
    buildPlayerRows(setup.players, setup.players.length);
    closeDialogs();
    showDialog($('dlg-new'));
  }

  function readSetup() {
    var rows = readPlayerRows();
    var used = {};
    rows.forEach(function (r) { used[(r.typed || r.hint).toLowerCase()] = true; });
    var seen = {};
    var players = rows.map(function (r, i) {
      // A blank box gets the name its hint showed.
      var name = r.typed || r.hint || (r.cpu ? pickCpuName(used) : humanDefault(1, 1));
      var base = name, n = 2;
      while (seen[name.toLowerCase()]) name = base + ' ' + (n++);
      seen[name.toLowerCase()] = used[name.toLowerCase()] = true;
      return { name: name, cpu: r.cpu };
    });
    return {
      players: players,
      target: Number($('ng-target').value),
      entry: Number($('ng-entry').value)
    };
  }

  /** Rematch: straight into a new game with the same players and settings, no setup screen. */
  function rematch() {
    if (state && state.mp && MP.isHost()) { startWifiGame(currentSetup(), state.mp.owners); return; }
    startGame(currentSetup());
  }

  function startGame(setup) {
    leaveWifi();   // a game on this device ends any multiplayer game (for everyone, if this is the host)
    Store.saveSettings(setup);
    resetPlay();
    state = G.create(setup);
    persist();
    render();
    Sound.play('pass');   // the dice handed to the first player
    scheduleCpu();
  }

  // ---------------------------------------------------------------- game over

  /** The results popup. `again`: brought back up with the Results button, so no fanfare. */
  function showGameOver(again) {
    var rematchBtn = document.querySelector('#dlg-over button[value=rematch]');
    if (rematchBtn) rematchBtn.hidden = !!(state && state.mp && !MP.isHost());
    var ranked = state.players.map(function (p, i) { return { p: p, i: i }; })
      .sort(function (a, b) { return b.p.score - a.p.score; });
    var names = state.winners.map(function (i) { return state.players[i].name; });
    var title, sub = '';

    if (state.players.length === 1) {
      var p = state.players[0];
      title = 'You made it to ' + fmt(state.target) + '!';
      sub = p.name + ' needed ' + p.turns + (p.turns === 1 ? ' turn (' : ' turns (') +
        p.busts + (p.busts === 1 ? ' bust).' : ' busts).');
      var best = fewestTurns(Store.loadRecords().games, state.target, state.id);
      if (state.rigged || Store.devMode) { /* not a real result: no record talk */ }
      else if (best == null || p.turns < best) sub += ' That’s a new record!';
      else sub += ' Your best is ' + best + (best === 1 ? ' turn.' : ' turns.');
    } else {
      title = names.length > 1 ? 'It’s a tie!' : G.winsText(names) + '!';
      sub = 'Played to ' + fmt(state.target) + '.';
    }
    if (Store.devMode) sub += ' Dev mode: this game isn’t saved to your records.';
    else if (state.rigged) sub += ' This game used the dev menu, so it isn’t saved to your records.';
    $('over-title').textContent = title;
    $('over-sub').textContent = sub;

    var ol = $('over-list');
    ol.innerHTML = '';
    ranked.forEach(function (r) {
      var li = h('li', state.winners.indexOf(r.i) >= 0 ? 'win' : '');
      var name = h('span', 'name', r.p.name);
      if (r.p.cpu) name.appendChild(h('span', 'badge', 'CPU'));
      li.appendChild(name);
      li.appendChild(h('span', 'score', fmt(r.p.score)));
      li.appendChild(h('span', 'muted small-text', r.p.turns + (r.p.turns === 1 ? ' turn' : ' turns') + ' · best turn ' + fmt(r.p.bestTurn)));
      ol.appendChild(li);
    });
    closeDialogs();
    showDialog($('dlg-over'));
    if (!again) Sound.play('game-over');
  }

  function fewestTurns(games, target, excludeId) {
    var best = null;
    games.forEach(function (g) {
      if (g.id === excludeId || g.players.length !== 1 || g.target !== target) return;
      var p = g.players[0];
      if (p.score >= g.target && (best == null || p.turns < best)) best = p.turns;
    });
    return best;
  }

  // ---------------------------------------------------------------- records

  function fmtDate(ts) {
    try {
      return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    } catch (e) { return ''; }
  }

  function renderRecords() {
    var body = $('records-body');
    body.innerHTML = '';
    var games = Store.loadRecords().games;
    if (!games.length) {
      body.appendChild(h('p', 'muted', 'No finished games yet. Records appear here once you complete a game.'));
      $('btn-clear-records').hidden = true;
      return;
    }
    $('btn-clear-records').hidden = false;

    // Highlights
    var bestTurn = null, highScore = null;
    var solo = {};
    var byPlayer = {};
    games.forEach(function (g) {
      g.players.forEach(function (p) {
        if (!bestTurn || p.bestTurn > bestTurn.points) bestTurn = { points: p.bestTurn, name: p.name, cpu: p.cpu, date: g.date };
        if (g.players.length > 1 && (!highScore || p.score > highScore.score)) highScore = { score: p.score, name: p.name, cpu: p.cpu, date: g.date };
        var key = (p.cpu ? 'cpu:' : 'h:') + p.name.toLowerCase();
        var s = byPlayer[key] || (byPlayer[key] = { name: p.name, cpu: p.cpu, games: 0, wins: 0, best: 0, high: 0 });
        if (g.players.length > 1) {
          s.games += 1;
          if (g.winners.indexOf(p.name) >= 0) s.wins += 1;
          s.high = Math.max(s.high, p.score);
        }
        s.best = Math.max(s.best, p.bestTurn);
      });
      if (g.players.length === 1) {
        var p0 = g.players[0];
        var cur = solo[g.target];
        if (!cur || p0.turns < cur.turns) solo[g.target] = { turns: p0.turns, name: p0.name, date: g.date };
      }
    });

    var hl = h('div', 'highlights');
    function card(label, value, detail) {
      var c = h('div', 'hl-card');
      c.appendChild(h('div', 'hl-label', label));
      c.appendChild(h('div', 'hl-value', value));
      if (detail) c.appendChild(h('div', 'hl-detail muted small-text', detail));
      hl.appendChild(c);
    }
    card('Games played', fmt(games.length));
    if (bestTurn) card('Biggest single turn', fmt(bestTurn.points), bestTurn.name + (bestTurn.cpu ? ' (CPU)' : '') + ' · ' + fmtDate(bestTurn.date));
    Object.keys(solo).sort(function (a, b) { return b - a; }).forEach(function (target) {
      var r = solo[target];
      card('Fewest turns to ' + fmt(Number(target)), String(r.turns), r.name + ' · ' + fmtDate(r.date) + ' · solo');
    });
    if (highScore) card('Highest final score', fmt(highScore.score), highScore.name + (highScore.cpu ? ' (CPU)' : '') + ' · ' + fmtDate(highScore.date));
    body.appendChild(hl);

    // Player standings (multiplayer games)
    var standings = Object.keys(byPlayer).map(function (k) { return byPlayer[k]; })
      .filter(function (s) { return s.games > 0; })
      .sort(function (a, b) { return b.wins - a.wins || (b.wins / b.games) - (a.wins / a.games) || b.best - a.best; });
    if (standings.length) {
      body.appendChild(h('h3', null, 'Players'));
      var t = h('table', 'records-table');
      t.innerHTML = '<thead><tr><th>Player</th><th>Games</th><th>Wins</th><th>Win %</th><th>Best turn</th><th>High score</th></tr></thead>';
      var tb = h('tbody');
      standings.forEach(function (s) {
        var tr = h('tr');
        var nameTd = h('td', null, s.name);
        if (s.cpu) nameTd.appendChild(h('span', 'badge', 'CPU'));
        tr.appendChild(nameTd);
        tr.appendChild(h('td', null, String(s.games)));
        tr.appendChild(h('td', null, String(s.wins)));
        tr.appendChild(h('td', null, Math.round((s.wins / s.games) * 100) + '%'));
        tr.appendChild(h('td', null, fmt(s.best)));
        tr.appendChild(h('td', null, fmt(s.high)));
        tb.appendChild(tr);
      });
      t.appendChild(tb);
      body.appendChild(t);
    }

    // Recent games
    body.appendChild(h('h3', null, 'Recent games'));
    var rt = h('table', 'records-table');
    rt.innerHTML = '<thead><tr><th>Date</th><th>Result</th><th>Scores</th></tr></thead>';
    var rb = h('tbody');
    games.slice(0, 15).forEach(function (g) {
      var tr = h('tr');
      tr.appendChild(h('td', 'nowrap', fmtDate(g.date)));
      var result = g.players.length === 1
        ? g.players[0].name + ' reached ' + fmt(g.target) + ' in ' + g.players[0].turns + (g.players[0].turns === 1 ? ' turn' : ' turns')
        : g.winners.join(' & ') + (g.winners.length > 1 ? ' tied' : ' won');
      tr.appendChild(h('td', null, result));
      tr.appendChild(h('td', 'muted', g.players.map(function (p) { return p.name + ' ' + fmt(p.score); }).join(' · ')));
      rb.appendChild(tr);
    });
    rt.appendChild(rb);
    body.appendChild(rt);
  }

  function openRecords() {
    renderRecords();
    closeDialogs();
    showDialog($('dlg-records'));
  }

  function closeDialogs() {
    Array.prototype.forEach.call(document.querySelectorAll('dialog[open]'), function (d) { d.close(); });
  }

  // ---------------------------------------------------------------- local multiplayer

  /*
   * Playing on the same Wi-Fi, each person on their own phone (js/mp.js for how; js/net.js for
   * finding each other). The device that hosts runs the game as usual and sends each move to the
   * others; a guest's screen plays those moves back as they come (dice tumbling, chimes, toasts),
   * one after another, and sends its own moves to the host. Your own game on this device is left
   * alone and comes back when you leave the multiplayer game.
   */
  var remoteQueue = [];       // guest: moves from the host still to show (they wait for the dice to land)
  var wifiStatus = 'idle';    // from js/mp.js: searching, hosting, connected, host-away, rejoining...
  var stopWatching = null;    // stops the Nearby list
  var awaySince = null, awaySeat = -1, awayAsked = false;   // host: an away player's turn, waiting
  var AWAY_ASK_MS = 45000;    // how long the host waits before offering the computer as a stand-in
  var wakeLock = null;

  function hostName() {
    var s = MP.saved();
    return (s && s.hostName) || 'The host';
  }

  /** The status line while a multiplayer game waits on someone who's away ('' when it isn't waiting). */
  function waitingText() {
    if (!state || !state.mp || state.over) return '';
    if (MP.isGuest() && !MP.connected()) {
      return wifiStatus === 'rejoining' || wifiStatus === 'connecting'
        ? 'Reconnecting to ' + G.possessive(hostName()) + ' game…'
        : 'Waiting for ' + hostName() + ' to come back…';
    }
    var owner = MP.ownerOf(state, state.current);
    if (!owner || isCpuSeat(state.current)) return '';
    if (MP.presence()[owner] === 'away' && owner !== MP.me()) {
      return 'Waiting for ' + G.current(state).name + ' to come back…';
    }
    return '';
  }

  /** Leave any multiplayer game: the host ends it for everyone; a guest just leaves. */
  function leaveWifi() {
    remoteQueue = [];
    if (MP.isHost()) MP.end();
    else if (MP.isGuest()) MP.leave();
    releaseWake();
  }

  /** Host: start the game from the lobby (or a rematch), with the same people on the same seats. */
  function startWifiGame(setup, owners) {
    var seen = {};
    setup.players.forEach(function (p) {   // two "Player"s become "Player" and "Player 2"
      var base = p.name || 'Player', name = base, n = 2;
      while (seen[name.toLowerCase()]) name = base + ' ' + (n++);
      seen[name.toLowerCase()] = true;
      p.name = name;
    });
    resetPlay();
    state = G.create(setup);
    state.mp = { hostId: MP.me(), owners: owners.slice(), standIn: [] };
    closeDialogs();
    render();
    Sound.play('pass');
    MP.broadcast(state, { type: 'start' });
    keepAwake();
    scheduleCpu();
  }

  /** Back to your own game on this device (after leaving, or the host stopping), with a message. */
  function restoreLocal(msg) {
    remoteQueue = [];
    releaseWake();
    resetPlay();
    var saved = Store.loadSession();
    state = null;
    if (G.isValid(saved)) {
      try { G.repair(saved); state = saved; } catch (e) { state = null; }
    }
    render();
    renderWifi();
    if (msg) toast(msg);
    if (state && !state.over) scheduleCpu(1200);
  }

  /** Guest: a move (or the whole game) from the host. Shown in order, each after the last has landed. */
  function receiveUpdate(st, ev) {
    remoteQueue.push({ st: st, ev: ev });
    drainRemote();
  }
  function drainRemote() {
    while (remoteQueue.length && !animating && !holding) {
      var u = remoteQueue.shift();
      showRemote(u.st, u.ev);
    }
  }
  function showRemote(st, ev) {
    sentMove = false;
    clearTimeout(sentTimer);
    var sameGame = state && state.mp && state.id === st.id;
    if (!sameGame || !ev || ev.type === 'start') {
      // A new game, or a change that isn't a move (someone's away, the computer standing in):
      // take it as it is.
      resetPlay();
      state = st;
      if (!sameGame || (ev && ev.type === 'start')) {
        Array.prototype.forEach.call(document.querySelectorAll('#dlg-lobby[open], #dlg-wifi[open], #dlg-over[open], #dlg-rejoin[open]'),
          function (d) { d.close(); });
        if (ev && ev.type === 'start') Sound.play('pass');
        keepAwake();
      }
      recordIfOver();
      render();
      renderWifi();
      return;
    }
    state = st;
    present(ev);
  }

  /** Back in the game after reconnecting: the host's game as it is now, no replaying. */
  function adoptWifi(st) {
    remoteQueue = [];
    sentMove = false;
    resetPlay();
    state = st;
    Array.prototype.forEach.call(document.querySelectorAll('#dlg-lobby[open], #dlg-wifi[open], #dlg-rejoin[open]'),
      function (d) { d.close(); });
    recordIfOver();
    render();
    renderWifi();
    keepAwake();
  }

  /** Host: a guest's move. Played if it's theirs to make, now. */
  function onGuestMove(from, m) {
    if (!state || !state.mp || animating || holding || !MP.isHost()) return;
    if (!MP.mayMove(state, from, m)) return;
    move(m);
  }

  /**
   * Host: someone away on their turn. After a while the host can let the computer play for them
   * until they're back (it hands back the moment they return), or keep waiting.
   */
  function checkAwayTurn() {
    var bar = $('wifi-bar');
    if (!state || !state.mp || !MP.isHost() || state.over) { bar.hidden = true; awaySince = null; return; }
    var owner = MP.ownerOf(state, state.current);
    var away = owner && owner !== MP.me() && MP.presence()[owner] === 'away' && !MP.isStandIn(state, state.current);
    if (!away) { bar.hidden = true; awaySince = null; awayAsked = false; return; }
    if (awaySeat !== state.current || awaySince === null) { awaySeat = state.current; awaySince = Date.now(); awayAsked = false; }
    if (!awayAsked && Date.now() - awaySince >= AWAY_ASK_MS) {
      var name = G.current(state).name;
      $('wifi-bar-text').textContent = name + ' is away.';
      $('wifi-standin').textContent = 'Computer plays for ' + name;
      bar.hidden = false;
    }
  }

  /** Host: someone's back. If the computer was standing in for them, they take their seat back. */
  function onPresence(p) {
    if (state && state.mp && MP.isHost() && state.mp.standIn) {
      var changed = false;
      state.mp.owners.forEach(function (o, i) {
        if (o && state.mp.standIn[i] && p[o] === 'here') { state.mp.standIn[i] = false; changed = true; }
      });
      if (changed && !animating && !holding) MP.broadcast(state, null);
    }
    render();
    renderWifi();
    checkAwayTurn();
  }

  /** The header pill and the Wi-Fi menu items. */
  function renderWifi() {
    var pill = $('wifi-pill'), inGame = !!(state && state.mp) || !!MP.role();
    pill.hidden = !inGame;
    $('btn-wifi-pause').hidden = !(MP.isHost() && state && state.mp && !state.over);
    $('btn-wifi-leave').hidden = !MP.isGuest() && !(state && state.mp && !MP.role());
    if (!inGame) return;
    var text = 'Connected', cls = 'wifi-pill';
    if (MP.isHost()) {
      var here = 0, p = MP.presence(), seen = {};
      ((state && state.mp && state.mp.owners) || []).forEach(function (o) {
        if (o && !seen[o]) { seen[o] = true; if (o === MP.me() || p[o] === 'here') here++; }
      });
      text = here > 1 ? here + ' here' : 'Only you here';
      if (wifiStatus === 'offline') { text = 'Offline'; cls += ' bad'; }
    } else if (MP.isGuest()) {
      if (MP.connected()) text = 'Connected';
      else if (wifiStatus === 'rejoin-failed' || wifiStatus === 'host-away') { text = 'Host away'; cls += ' bad'; }
      else { text = 'Reconnecting…'; cls += ' busy'; }
    }
    pill.textContent = text;
    pill.className = cls;
  }

  // The screen staying on during a multiplayer game: a phone going to sleep is the commonest way to
  // drop out. Where the browser allows it (and only while the page is on screen).
  function keepAwake() {
    if (!navigator.wakeLock || wakeLock || document.hidden || !state || !state.mp) return;
    navigator.wakeLock.request('screen').then(function (l) {
      wakeLock = l;
      l.addEventListener('release', function () { if (wakeLock === l) wakeLock = null; });
    }).catch(function () { /* not allowed now (battery saver, say): no matter */ });
  }
  function releaseWake() {
    if (wakeLock) { try { wakeLock.release(); } catch (e) { /* gone */ } wakeLock = null; }
  }

  // ------------------------------------------------ Play on Wi-Fi

  function myWifiName() {
    var s = MP.saved();
    if (s && s.name) return s.name;
    var setup = Store.loadSettings();
    var me = setup && setup.players && setup.players.filter(function (p) { return !p.cpu && !isDefaultName(p.name); })[0];
    return me ? me.name : '';
  }

  function openWifi() {
    closeDialogs();
    var ok = MP.available();
    $('wifi-name').value = myWifiName();
    $('wifi-games').innerHTML = '';
    $('wifi-host').disabled = !ok;
    var paused = MP.saved();
    var resume = $('wifi-resume');
    resume.hidden = true;
    if (ok && paused && paused.role === 'host' && paused.paused && G.isValid(paused.state) && !paused.state.over) {
      var others = paused.state.players.filter(function (p, i) { return MP.ownerOf(paused.state, i) !== MP.me(); })
        .map(function (p) { return p.name; });
      resume.textContent = 'Resume your multiplayer game' + (others.length ? ' with ' + nameList(others) : '');
      resume.hidden = false;
    }
    if (!ok) {
      wifiNote(window.location.protocol === 'file:'
        ? 'Local multiplayer needs the game opened from its web address, not from a file.'
        : 'This browser can’t do local multiplayer.');
    } else {
      wifiNote('Looking for games on this Wi-Fi…');
      if (stopWatching) stopWatching();
      stopWatching = MP.watchGames();
    }
    showDialog($('dlg-wifi'));
  }

  function wifiNote(text) { $('wifi-note').textContent = text; }

  /** "Alex", "Alex and Sam", "Alex, Sam and Jo". */
  function nameList(names) {
    return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }

  function renderWifiGames(list) {
    var box = $('wifi-games');
    box.innerHTML = '';
    var mine = MP.saved();
    list.forEach(function (g) {
      var b = h('button', 'wifi-game');
      b.type = 'button';
      b.appendChild(h('span', 'wifi-game-name', G.possessive(g.hostName) + ' game'));
      var rejoin = mine && mine.gameId === g.gameId;
      var sub = (g.players || []).join(', ') + ' · ' + (g.phase === 'lobby' ? 'waiting to start' : rejoin ? 'tap to rejoin' : 'playing');
      b.appendChild(h('span', 'wifi-game-sub', sub));
      b.addEventListener('click', function () { joinWifi(g); });
      box.appendChild(b);
    });
    if (!list.length && wifiStatus === 'ready') wifiNote('No games on this Wi-Fi yet. Host one, or wait for someone to host theirs.');
    else if (list.length) wifiNote('Tap a game to join it.');
  }

  function joinWifi(g) {
    var name = $('wifi-name').value.trim() || humanDefault(1, 1);
    if (stopWatching) { stopWatching(); stopWatching = null; }
    wifiNote('Joining ' + G.possessive(g.hostName) + ' game…');
    leaveWifi();
    MP.join(g, name).catch(function () {
      wifiNote('Couldn’t connect to ' + G.possessive(g.hostName) + ' game. Try again?');
      MP.forget();
      stopWatching = MP.watchGames();
    });
  }

  function hostWifi() {
    var name = $('wifi-name').value.trim() || humanDefault(1, 1);
    if (stopWatching) { stopWatching(); stopWatching = null; }
    leaveWifi();
    var setup = currentSetup();
    MP.host(name, { target: setup.target, entry: setup.entry }).catch(function () {
      wifiNote('Couldn’t reach the internet to set up a game. Phones need an internet connection to find each other (the game itself runs over your Wi-Fi).');
    });
    $('dlg-wifi').close();
    renderLobby(MP.lobby(), MP.me(), MP.me());
    showDialog($('dlg-lobby'));
  }

  function resumeWifi() {
    var s = MP.saved();
    if (!s || !G.isValid(s.state)) return;
    if (stopWatching) { stopWatching(); stopWatching = null; }
    $('dlg-wifi').close();
    resetPlay();
    state = s.state;
    try { G.repair(state); } catch (e) { /* the host's own save: as it was */ }
    MP.resumeHost(state).catch(function () { renderWifi(); });
    render();
    renderWifi();
    keepAwake();
    scheduleCpu(1200);
  }

  // ------------------------------------------------ the lobby

  /** The lobby: the host arranges it, guests watch (and can change their own name). */
  function renderLobby(lobby, me, hostId) {
    if (!lobby) return;
    var host = MP.isHost();
    $('lobby-title').textContent = host ? 'Your multiplayer game' : G.possessive(hostName()) + ' multiplayer game';
    $('lobby-note').textContent = host
      ? 'Others on this Wi-Fi can join from Local multiplayer in their menu.'
      : 'Waiting for ' + hostName() + ' to start the game…';
    var box = $('lobby-players');
    var focusedOwn = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.seat;
    box.innerHTML = '';
    lobby.players.forEach(function (p, i) {
      var row = h('div', 'ng-row lobby-row');
      row.dataset.seat = String(i);
      var num = h(host ? 'button' : 'span', 'ng-num');
      if (host) {
        num.type = 'button';
        var grip = h('span', 'ng-grip');
        grip.setAttribute('aria-hidden', 'true');
        num.appendChild(grip);
        num.setAttribute('aria-label', 'Player ' + (i + 1) + '. Drag, or use the up and down arrow keys, to change the turn order.');
        bindRowDrag(num, row, lobbyReordered);
      }
      num.appendChild(h('span', 'ng-n', String(i + 1)));
      row.appendChild(num);
      var mine = !p.cpu && p.owner === me;
      if (mine) {
        var input = document.createElement('input');
        input.type = 'text';
        input.maxLength = 20;
        input.value = p.name;
        input.dataset.seat = String(i);
        input.setAttribute('aria-label', 'Player ' + (i + 1) + ' name');
        input.addEventListener('change', function () {
          var v = input.value.trim() || 'Player';
          if (host) MP.editLobby(function (l) { if (l.players[i]) l.players[i].name = v; });
          else MP.rename(v);
        });
        row.appendChild(input);
        if (focusedOwn === String(i)) setTimeout(function () { input.focus(); }, 0);
      } else {
        row.appendChild(h('span', 'lobby-name', p.name));
      }
      var tag = p.cpu ? 'Computer' : p.owner === me ? 'This phone' : p.owner === hostId ? G.possessive(hostName()) + ' phone' : 'Their phone';
      if (host && !p.cpu && p.owner !== me) tag = 'Their phone';
      row.appendChild(h('span', 'lobby-tag' + (p.cpu ? ' cpu' : ''), tag));
      // The host can take out computers and extra players on its own phone (not its first seat).
      var removable = host && (p.cpu || (p.owner === me && lobby.players.filter(function (q) { return !q.cpu && q.owner === me; })[0] !== p));
      if (removable) {
        var x = h('button', 'btn small ghost lobby-remove', '×');
        x.type = 'button';
        x.setAttribute('aria-label', 'Remove ' + p.name);
        x.addEventListener('click', function () { MP.editLobby(function (l) { l.players.splice(i, 1); }); });
        row.appendChild(x);
      }
      box.appendChild(row);
    });
    box.classList.toggle('reorderable', host && lobby.players.length > 1);
    var full = lobby.players.length >= MP.MAX_PLAYERS;
    $('lobby-host-tools').hidden = !host;
    $('lobby-add-cpu').disabled = $('lobby-add-me').disabled = full;
    selectValue($('lobby-target'), lobby.target);
    selectValue($('lobby-entry'), lobby.entry);
    $('lobby-target').disabled = $('lobby-entry').disabled = !host;
    $('lobby-start').hidden = !host;
    $('lobby-start').disabled = lobby.players.length < 2;
    $('lobby-cancel').textContent = host ? 'Cancel' : 'Leave';
    $('lobby-rules').textContent = 'First to ' + fmt(lobby.target) + ' · ' + (lobby.entry ? fmt(lobby.entry) + ' to get on the board' : 'no opening minimum');
    $('lobby-settings').hidden = !host;
    $('lobby-rules').hidden = host;
  }

  /** Host: the rows were dragged into a new order. */
  function lobbyReordered() {
    var order = Array.prototype.map.call(document.querySelectorAll('#lobby-players .lobby-row'), function (r) { return Number(r.dataset.seat); });
    MP.editLobby(function (l) { l.players = order.map(function (i) { return l.players[i]; }).filter(Boolean); });
  }

  function showLobby(lobby, me, hostId) {
    renderLobby(lobby, me, hostId);
    if (!$('dlg-lobby').open) { closeDialogs(); showDialog($('dlg-lobby')); }
  }

  function bindWifi() {
    $('btn-wifi').addEventListener('click', openWifi);
    $('wifi-host').addEventListener('click', hostWifi);
    $('wifi-resume').addEventListener('click', resumeWifi);
    $('dlg-wifi').addEventListener('close', function () {
      if (stopWatching) { stopWatching(); stopWatching = null; }
    });
    $('btn-wifi-pause').addEventListener('click', function () {
      MP.pause();
      restoreLocal('Paused. Pick it up again from Local multiplayer when you’re back together.');
    });
    $('btn-wifi-leave').addEventListener('click', function () {
      MP.leave();
      restoreLocal('You left the multiplayer game.');
    });
    $('lobby-add-cpu').addEventListener('click', function () {
      MP.editLobby(function (l) {
        var taken = {};
        l.players.forEach(function (p) { taken[p.name.toLowerCase()] = true; });
        l.players.push({ name: pickCpuName(taken), cpu: true, owner: null });
      });
    });
    $('lobby-add-me').addEventListener('click', function () {
      MP.editLobby(function (l) {
        var n = l.players.filter(function (p) { return !p.cpu; }).length + 1;
        l.players.push({ name: 'Player ' + n, cpu: false, owner: MP.me() });
      });
    });
    $('lobby-target').addEventListener('change', function () { MP.editLobby(function (l) { l.target = Number($('lobby-target').value); }); });
    $('lobby-entry').addEventListener('change', function () { MP.editLobby(function (l) { l.entry = Number($('lobby-entry').value); }); });
    $('lobby-start').addEventListener('click', function () {
      var l = MP.lobby();
      if (!l || l.players.length < 2) return;
      var s = MP.lobbySetup(l);
      startWifiGame(s.setup, s.owners);
    });
    $('lobby-cancel').addEventListener('click', function () {
      $('dlg-lobby').close();
      if (MP.isHost()) MP.end(); else MP.leave();
      renderWifi();
    });
    // Escape doesn't quietly close the lobby: you'd still be in it. Cancel / Leave do that.
    $('dlg-lobby').addEventListener('cancel', function (e) { e.preventDefault(); });
    $('rejoin-retry').addEventListener('click', function () {
      $('dlg-rejoin').close();
      MP.rejoin();
      renderWifi();
    });
    $('rejoin-back').addEventListener('click', function () {
      $('dlg-rejoin').close();
      MP.leave();
      restoreLocal();
    });
    $('wifi-wait').addEventListener('click', function () { awayAsked = true; $('wifi-bar').hidden = true; });
    $('wifi-standin').addEventListener('click', function () {
      $('wifi-bar').hidden = true;
      if (!state || !state.mp) return;
      state.mp.standIn[state.current] = true;
      MP.broadcast(state, null);
      render();
      scheduleCpu();
    });

    MP.on('status', function (s) {
      wifiStatus = s;
      if (s === 'offline' && $('dlg-wifi').open) wifiNote('Couldn’t reach the internet to find games. Phones need an internet connection to find each other (the game itself runs over your Wi-Fi).');
      if (s === 'ready' && $('dlg-wifi').open && !$('wifi-games').children.length) wifiNote('No games on this Wi-Fi yet. Host one, or wait for someone to host theirs.');
      renderWifi();
      if (state && state.mp) renderTurnInfo();
    });
    MP.on('games', renderWifiGames);
    MP.on('lobby', function (lobby, me, hostId) { showLobby(lobby, me, hostId); });
    MP.on('move', onGuestMove);
    MP.on('welcome', adoptWifi);
    MP.on('update', receiveUpdate);
    MP.on('presence', onPresence);
    MP.on('rejected', function (reason) {
      if ($('dlg-lobby').open) $('dlg-lobby').close();
      restoreLocal(reason === 'full' ? 'That game is full (six players).'
        : reason === 'started' ? 'That game has already started without you.'
        : 'That game isn’t running anymore.');
    });
    MP.on('rejoin-failed', function (name) {
      $('rejoin-text').textContent = G.possessive(name) + ' game isn’t running right now. Their app may be closed, or the game has ended.';
      if (!$('dlg-rejoin').open) { closeDialogs(); showDialog($('dlg-rejoin')); }
      renderWifi();
    });
    MP.on('paused', function () {
      restoreLocal(hostName() + ' paused the game. Pick it up again from Local multiplayer when you’re back together.');
    });
    MP.on('ended', function () {
      if ($('dlg-lobby').open) $('dlg-lobby').close();
      restoreLocal(hostName() + ' ended the multiplayer game.');
    });

    setInterval(checkAwayTurn, 3000);
    document.addEventListener('visibilitychange', function () {
      MP.setVisible(!document.hidden);
      if (!document.hidden) keepAwake();
    });
  }

  /**
   * On opening the app: back into the multiplayer game you were in, if any. The host carries on hosting
   * its saved game; a guest shows its last copy and reconnects (or says it can't). Returns true
   * when a multiplayer game took over the screen.
   */
  function resumeWifiOnLaunch() {
    var s = MP.saved();
    if (!s || s.paused) return false;
    if (!MP.available()) return false;
    if (s.role === 'host') {
      if (!G.isValid(s.state) || s.state.over) { MP.forget(); return false; }
      state = s.state;
      try { G.repair(state); } catch (e) { MP.forget(); state = null; return false; }
      MP.resumeHost(state).catch(function () { renderWifi(); });
      render();
      renderWifi();
      keepAwake();
      scheduleCpu(1200);
      return true;
    }
    if (s.role === 'guest') {
      state = G.isValid(s.state) ? s.state : null;
      MP.rejoin();
      render();
      renderWifi();
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- setup

  // ---------------------------------------------------------------- volume and settings

  var VOLUME_NAMES = ['muted', 'low', 'medium', 'high'];
  var lastVolume = 100;   // the level before muting, which the Settings mute button goes back to

  /** The header speaker, and the volume in Settings, show the current level. */
  function renderVolume() {
    var v = Sound.volume(), level = Sound.level(), name = VOLUME_NAMES[level];
    if (v > 0) lastVolume = v;
    var b = $('btn-sound');
    b.setAttribute('data-level', String(level));
    var next = level === 0 ? 'turn the sound on' : level === 1 ? 'mute' : 'lower it';
    b.setAttribute('aria-label', 'Volume: ' + name + '. Click to ' + next + '.');
    b.title = 'Volume: ' + name + (level ? ' (' + v + '%)' : '');
    var m = $('set-mute');
    m.setAttribute('data-level', String(level));
    m.setAttribute('aria-label', level ? 'Mute' : 'Turn the sound on');
    m.title = level ? 'Mute' : 'Turn the sound on';
    if (Number($('set-volume').value) !== v) $('set-volume').value = String(v);
    $('set-volume-out').textContent = level ? v + '%' : 'Off';
  }

  /** Computer speed: a setting for every game. Games saved before it was a setting kept their
   *  own speed (and the last new-game setup had one), so the first load takes it from there. */
  function loadCpuSpeed() {
    var prefs = Store.loadPrefs();
    var v = prefs && prefs.cpuSpeed;
    if (!CPU_DELAY[v]) {
      var setup = Store.loadSettings(), saved = Store.loadSession();
      v = (setup && setup.cpuSpeed) || (saved && saved.cpuSpeed);
      // Kept as the setting from now on (new games no longer store a speed of their own).
      if (CPU_DELAY[v]) Store.savePrefs({ cpuSpeed: v });
    }
    cpuSpeed = CPU_DELAY[v] ? v : 'normal';
  }

  function savePref(key, value) {
    var prefs = Store.loadPrefs() || {};
    prefs[key] = value;
    Store.savePrefs(prefs);
  }

  function setCpuSpeed(v) {
    if (!CPU_DELAY[v]) return;
    cpuSpeed = v;
    savePref('cpuSpeed', v);
    if (cpuTimer) scheduleCpu();   // a computer waiting to move uses the new speed straight away
  }

  /*
   * Themes (css/style.css). index.html applies the saved one before the page shows; this keeps
   * it up to date when it's changed here or in another tab.
   */
  var THEMES = ['cozy-dark', 'cozy-light', 'dark', 'light', 'starlight', 'doodle'];
  function savedTheme() {
    var prefs = Store.loadPrefs();
    return prefs && THEMES.indexOf(prefs.theme) >= 0 ? prefs.theme : THEMES[0];
  }
  function applyTheme(theme) {
    var root = document.documentElement;
    if (theme === THEMES[0]) root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
    // The browser's own bar on phones (and the installed app's) matches the header.
    var meta = document.querySelector('meta[name="theme-color"]');
    var bar = window.getComputedStyle(root).getPropertyValue('--bar').trim();
    if (meta && bar) meta.setAttribute('content', bar);
    // A new theme recolours iOS's own bars, which can make it measure the screen again.
    if (document.body) { updateFit(); setTimeout(updateFit, 300); }
  }
  function setTheme(theme) {
    if (THEMES.indexOf(theme) < 0) return;
    savePref('theme', theme);
    applyTheme(theme);
  }

  /*
   * Help text, which can be hidden in Settings once you know the game: the line of keyboard
   * shortcuts under the Roll and Bank buttons (wider screens only: phones have no keys to press)
   * and "Dice you set aside appear here." in the empty Set Aside tray. index.html applies it
   * before the page shows, so neither flashes in and out.
   */
  function helpShown() {
    var prefs = Store.loadPrefs();
    return !(prefs && prefs.helpText === false);
  }
  function applyHelpText() {
    document.documentElement.classList.toggle('hide-help', !helpShown());
    if (document.body) updateFit();
  }
  function setHelpText(show) {
    savePref('helpText', show);
    applyHelpText();
  }

  function renderSettings() {
    renderVolume();
    var help = helpShown() ? 'show' : 'hide';
    Array.prototype.forEach.call(document.querySelectorAll('input[name=help-text]'), function (r) {
      r.checked = r.value === help;
    });
    Array.prototype.forEach.call(document.querySelectorAll('input[name=cpu-speed]'), function (r) {
      r.checked = r.value === cpuSpeed;
    });
    var theme = savedTheme();
    Array.prototype.forEach.call(document.querySelectorAll('input[name=theme]'), function (r) {
      r.checked = r.value === theme;
    });
  }

  function openSettings() {
    renderSettings();
    closeDialogs();
    showDialog($('dlg-settings'));
  }

  /**
   * The Scoring table under the scoreboard stays the way it was last left, open or folded away.
   * Not a setting, just remembered with them.
   */
  function bindCheatsheet() {
    var cs = $('cheatsheet');
    var prefs = Store.loadPrefs();
    cs.open = !!(prefs && prefs.scoringOpen);
    cs.addEventListener('toggle', function () {
      var now = Store.loadPrefs();
      if (!!(now && now.scoringOpen) !== cs.open) savePref('scoringOpen', cs.open);
    });
  }

  function bindSettings() {
    // Each volume change plays a short preview at the new level (silent when it's muted).
    $('btn-sound').addEventListener('click', function () { Sound.stepVolume(); renderVolume(); Sound.preview(); });
    $('btn-settings').addEventListener('click', openSettings);
    $('set-volume').addEventListener('input', function () {
      Sound.setVolume(Number($('set-volume').value));
      renderVolume();
    });
    // Letting go of the slider plays the preview at the new level.
    $('set-volume').addEventListener('change', function () { Sound.preview(); });
    $('set-mute').addEventListener('click', function () {
      Sound.setVolume(Sound.volume() ? 0 : lastVolume);
      renderVolume();
      Sound.preview();
    });
    Array.prototype.forEach.call(document.querySelectorAll('input[name=cpu-speed]'), function (r) {
      r.addEventListener('change', function () { if (r.checked) setCpuSpeed(r.value); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('input[name=theme]'), function (r) {
      r.addEventListener('change', function () { if (r.checked) setTheme(r.value); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('input[name=help-text]'), function (r) {
      r.addEventListener('change', function () { if (r.checked) setHelpText(r.value === 'show'); });
    });
    renderVolume();
  }

  // The menu that drops down from the header button, at every screen size.
  function menuOpen() { return document.querySelector('.topbar').classList.contains('menu-open'); }
  function setMenu(open) {
    var btn = $('btn-menu');
    document.querySelector('.topbar').classList.toggle('menu-open', open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  }

  function bindMenu() {
    $('btn-menu').addEventListener('click', function () { setMenu(!menuOpen()); });
    // Picking an item closes the menu.
    $('topnav').addEventListener('click', function (e) {
      if (e.target.closest('button')) setMenu(false);
    });
    // A tap anywhere else closes it.
    document.addEventListener('click', function (e) {
      if (menuOpen() && !e.target.closest('.top-actions')) setMenu(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && menuOpen()) { setMenu(false); $('btn-menu').focus(); }
    });
  }

  /** A copy of some markup, without ids (so they stay unique). */
  function copyOf(el) {
    var c = el.cloneNode(true);
    c.removeAttribute('id');
    Array.prototype.forEach.call(c.querySelectorAll('[id]'), function (n) { n.removeAttribute('id'); });
    return c;
  }

  /**
   * Popups would normally put the cursor in their first control when they open, which on a
   * phone pops up the keyboard or a picker straight away. Point that at each popup's heading
   * instead: it can take focus (for screen readers and the keyboard) but types nothing.
   */
  function quietDialogFocus() {
    Array.prototype.forEach.call(document.querySelectorAll('dialog h2'), function (h2) {
      h2.tabIndex = -1;
      h2.setAttribute('autofocus', '');
    });
  }

  /** Open a popup with its heading focused (some browsers ignore autofocus on a heading). */
  function showDialog(d) {
    d.showModal();
    var h2 = d.querySelector('h2');
    if (h2 && document.activeElement !== h2) h2.focus({ preventScroll: true });
  }

  function bind() {
    quietDialogFocus();
    $('btn-roll').addEventListener('click', onRoll);
    $('btn-bank').addEventListener('click', onBank);
    $('btn-roll').addEventListener('pointerdown', notePressDown);
    $('btn-bank').addEventListener('pointerdown', notePressDown);
    $('btn-new').addEventListener('click', openNewGame);
    bindSettings();
    bindCheatsheet();
    bindMenu();
    bindWifi();
    $('btn-records').addEventListener('click', openRecords);
    $('btn-rules').addEventListener('click', function () {
      closeDialogs();
      $('rules-scoring').open = false;   // the rules come first; scoring is one tap away
      showDialog($('dlg-rules'));
    });
    // Phones: Scoring and Game log live in the menu instead of the side panels.
    $('scoring-body').appendChild(copyOf($('scoring-content')));
    $('btn-scoring').addEventListener('click', function () {
      closeDialogs();
      $('scoring-game').textContent = state ? 'This game: ' + targetText().replace(/^F/, 'f') + '.' : '';
      showDialog($('dlg-scoring'));
    });
    $('btn-log').addEventListener('click', function () {
      closeDialogs();
      fillLog($('log-full'));
      showDialog($('dlg-log'));
      $('log-full').scrollTop = 0;
    });

    $('ng-count').addEventListener('change', function () {
      buildPlayerRows(readPlayerRows(), Number($('ng-count').value));
    });
    $('dlg-new').addEventListener('close', function () {
      if ($('dlg-new').returnValue === 'start') startGame(readSetup());
      $('dlg-new').returnValue = '';
    });
    $('dlg-over').addEventListener('close', function () {
      var v = $('dlg-over').returnValue;
      $('dlg-over').returnValue = '';
      if (v === 'rematch') rematch();
    });
    $('btn-clear-records').addEventListener('click', function () {
      if (window.confirm('Delete all saved records? This can’t be undone.')) {
        Store.clearRecords();
        renderRecords();
      }
    });

    document.addEventListener('keydown', function (e) {
      if (dialogOpen() || e.ctrlKey || e.metaKey || e.altKey) return;
      var tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      var k = e.key.toLowerCase();
      if (k >= '1' && k <= '6') {
        var i = Number(k) - 1;
        toggleDie(i);
        e.preventDefault();
      } else if (k === 'r') { if (!e.repeat) onRoll(); e.preventDefault(); }   // holding a key down isn't more presses
      else if (k === 'b') { if (!e.repeat) onBank(); e.preventDefault(); }
    });
  }

  /**
   * Offline play for the installed game (see sw.js). Only over http(s): browsers don't run
   * service workers for file://, so a local copy works exactly as before.
   */
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator) || !/^https?:$/.test(window.location.protocol)) return;
    var go = function () {
      navigator.serviceWorker.register('sw.js').catch(function () { /* offline play just isn't available */ });
    };
    if (document.readyState === 'complete') go();
    else window.addEventListener('load', go);
  }

  function init() {
    registerServiceWorker();
    loadCpuSpeed();
    applyTheme(savedTheme());
    applyHelpText();
    bind();
    // Re-check whether the game fits whenever the screen or the page's size changes.
    window.addEventListener('resize', updateFit);
    window.addEventListener('orientationchange', updateFit);
    window.addEventListener('pageshow', updateFit);
    window.addEventListener('load', function () { updateFit(); setTimeout(updateFit, 500); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) updateFit(); });
    if (window.ResizeObserver) new ResizeObserver(updateFit).observe(document.body);
    if (!Store.available()) toast('This browser is blocking storage, so games won’t be saved.');

    // Another tab changed the game: pick it up now, rather than at this tab's next move.
    window.addEventListener('storage', function (e) {
      if (e.key === null || e.key === Store.sessionKey) syncFromSave();
      // Settings changed in another tab apply here too.
      if (e.key === null || e.key === Sound.key) { Sound.reload(); renderVolume(); }
      if (e.key === null || e.key === Store.prefsKey) { loadCpuSpeed(); applyTheme(savedTheme()); applyHelpText(); if ($('dlg-settings').open) renderSettings(); if (cpuTimer) scheduleCpu(); }
    });
    // Back on the page (switched tabs or apps, or restored from the back/forward cache):
    // catch up with any change made meanwhile, then let a waiting computer carry on.
    window.addEventListener('pageshow', function (e) { if (e.persisted) syncFromSave(); });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      if (!syncFromSave()) scheduleCpu();
    });

    saveOk = Store.available();
    if (resumeWifiOnLaunch()) { revealPage(); return; }   // back into the multiplayer game you were in
    var saved = Store.loadSession();
    var restored = false, fixes = [];
    if (G.isValid(saved)) {
      try {
        fixes = G.repair(saved);   // re-derive the turn phase etc. from the saved dice
        restored = true;
      } catch (e) {
        restored = false;  // unreadable save: start fresh rather than load a broken game
      }
    }
    if (restored) {
      state = saved;
      // Only write it back if loading changed something: a plain reload leaves the save alone
      // (so it doesn't disturb a game going on in another tab).
      if (recordIfOver() || fixes.length) persist();
      render();
      if (!state.over) scheduleCpu(1200);   // picks up quietly where it left off
    } else {
      render();
      openNewGame();
    }
    revealPage();
  }

  // The page has been hidden while loading (index.html); show it once this first screen is
  // laid out, two frames later, so nothing half-built flickers into view.
  function revealPage() {
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { document.documentElement.classList.remove('loading'); });
    });
  }

  // A small window into the game for the dev menu (js/dev.js).
  TenK.App = {
    state: function () { return state; },
    nextRollCount: function () { return state && !state.over ? G.nextRollCount(state) : 6; },
    canRig: canRig,
    rigRoll: onRigRoll,
    closeDialogs: closeDialogs,
    showDialog: showDialog
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window.TenK = window.TenK || {});
