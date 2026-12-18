/*
 * Ten Thousand: UI wiring.
 * Renders the state from TenK.Game, handles input, drives CPU turns and
 * saves after every change so a game can be resumed after closing the tab.
 */
(function (TenK) {
  'use strict';

  var S = TenK.Scoring, G = TenK.Game, Store = TenK.Storage, Dice = TenK.Dice, AI = TenK.AI, Sound = TenK.Sound;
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

  function isHumanTurn() { return !!state && !state.over && !G.current(state).cpu; }
  function canInteract() { return isHumanTurn() && !animating && !holding; }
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
   * The screen's real height. On a phone or tablet the game is exactly one screen tall, the dice
   * table stretching to fill whatever room is left (css: --app-height), so it has to be right.
   * CSS's own screen height (100vh, 100dvh) can be wrong in the installed iPhone or iPad app:
   * drawn under the status bar (the dark themes' "black-translucent" mode), iOS can report the
   * screen short by the status bar's height, typically on the first launch after it's added to
   * the home screen, leaving an empty strip under the game (or on an iPad, a page that scrolls by
   * that much). So it's measured here instead, and measured again whenever it could change
   * (resizing, turning, coming back to the app, switching themes).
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
    // Only the installed iPhone or iPad app (navigator.standalone is Apple's) in translucent
    // mode: there the page covers the whole screen, so the screen's height is the page's. When
    // the reported height is short by about the status bar's height, use the screen's. iOS gives
    // the screen's size as if it were upright, so turned sideways its height is the short side.
    if (window.navigator.standalone === true && window.screen) {
      var meta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
      if (meta && meta.getAttribute('content') === 'black-translucent') {
        var sw = window.screen.width, sh = window.screen.height;
        var full = window.innerWidth < h ? Math.max(sw, sh) : Math.min(sw, sh), top = safeTop();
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
      if (p.cpu) name.appendChild(h('span', 'badge', 'CPU'));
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

    if (state.over) {
      var names = state.winners.map(function (i) { return state.players[i].name; });
      if (state.players.length === 1) msg = names[0] + ' reached ' + fmt(state.target) + ' in ' + state.players[0].turns + (state.players[0].turns === 1 ? ' turn!' : ' turns!');
      else msg = G.winsText(names) + ' with ' + fmt(state.players[state.winners[0]].score) + '!';
      cls += ' win';
    } else if (holding) {
      msg = 'Final round! Everyone else gets one more turn.';
    } else if (animating) {
      msg = who + ' is rolling…';
    } else if (t.phase === 'ready') {
      msg = prefix + (p.cpu ? who + ' is up.' : G.possessive(who) + ' turn. Roll the dice!');
    } else if (t.phase === 'bust') {
      msg = 'Bust! No scoring dice' + (t.points ? ', so ' + fmt(t.points) + ' points are lost.' : '.') +
        (p.cpu ? '' : ' Pass the dice.');
      cls += ' bad';
    } else if (p.cpu) {
      msg = prefix + who + ' is thinking…';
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
    hint.classList.remove('help-hint');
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
      hint.classList.toggle('help-hint', !!info.entry);   // the opening-minimum reminder: help text (css)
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

  /**
   * Roll the dice (keeping the selected or scoring ones first). In dev mode (?dev) the faces can
   * be chosen: `forced` from a dev roll button under the controls, or else whatever the dev menu
   * has set for the next roll.
   */
  function doRoll(forced) {
    if (!G.canRoll(state)) return;
    logShownUpTo = state.log.length;
    var n = G.nextRollCount(state);
    var faces = forced ? forced.slice(0, n) : TenK.Dev ? TenK.Dev.takeRoll(n) : null;
    var res = G.roll(state, faces ? riggedRng(faces) : rng);
    if (!res) return;
    if (faces) state.rigged = true;   // a dev game: kept out of the records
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

  function doBank() {
    var res = G.bank(state);
    if (!res) return;
    // A bank that ends the game goes straight to the results, which show the scores, so no
    // "banked" message (or pass sound) over them.
    if (!state.over) toast(res.player + ' banked ' + fmt(res.banked) + '.');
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

  function doEndBust() {
    if (!G.endBust(state)) return;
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
    if (canInteract() && G.toggle(state, i)) { persist(); render(); }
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
    if (!state || state.over || animating || holding || !G.current(state).cpu) return;
    var d = delay != null ? delay : (CPU_DELAY[cpuSpeed] || CPU_DELAY.normal);
    cpuTimer = setTimeout(cpuStep, d);
  }

  function cpuStep() {
    cpuTimer = null;
    if (!state || state.over || animating || holding || !G.current(state).cpu) return;
    // Paused while the page isn't on screen (another tab, the phone's home screen): the computer
    // carries on when you come back, so you never miss its turn. It also means two open tabs
    // can't both play the computer's turn.
    if (document.hidden) return;
    if ($('dlg-new').open || $('dlg-dev').open) { scheduleCpu(); return; }  // pause while a setup dialog is open
    if (syncFromSave()) return;
    var t = state.turn;
    if (t.phase === 'ready') { doRoll(); return; }
    if (t.phase === 'bust') { doEndBust(); return; }
    if (t.phase === 'rolled') {
      var d = AI.decide(state);
      var wanted = d.selected.slice().sort(function (a, b) { return a - b; });
      if (!sameSet(wanted, t.selected)) {
        G.setSelection(state, wanted);   // show the choice first, act on the next step
        persist();
        render();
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
   * A name the game made up rather than one someone typed: "Player 2", in dev mode "Dev 2", or
   * for a computer, a name from its pool. Those go back to being hints in an empty box next time.
   * A person's name is only made up if it's one of the "Player" defaults: the computer pools are
   * ordinary names (June, Ruby...), and a person really called June keeps their name.
   */
  function isDefaultName(name, cpu) {
    var n = String(name || '').trim();
    if (!n) return true;
    // "Computer" / "You" were the defaults in earlier versions; treat saved ones as defaults too.
    if (/^player( \d+)?$/i.test(n) || /^computer( \d+)?$/i.test(n) || /^you$/i.test(n)) return true;
    if (Store.devMode && /^dev( \d+)?$/i.test(n)) return true;
    return !!cpu && isPoolName(n);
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
        typed: p.typed != null ? p.typed : (isDefaultName(name, p.cpu) ? '' : name),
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
  function bindRowDrag(handle, row) {
    var drag = null;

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
      renumberRows();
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
      renumberRows();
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
    startGame(currentSetup());
  }

  function startGame(setup) {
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
   * shortcuts under the Roll and Bank buttons (wider screens only: phones have no keys to press),
   * "Dice you set aside appear here." in the empty Set Aside tray, and the reminder under the
   * buttons of how much you need to get on the board. index.html applies it before the page
   * shows, so none of them flash in and out.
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

  /**
   * The game's version, shown small at the bottom of Settings ("v36"), so you can tell which one
   * a phone or the installed app is running. It's the number on the scripts' ?v= links, which
   * make bumps once per commit (tools/bump-version.py), so it's always the current one.
   */
  function showVersion() {
    var el = $('app-version');
    var script = document.querySelector('script[src*="js/app.js"]');
    var m = script && /[?&]v=(\d+)/.exec(script.getAttribute('src'));
    el.textContent = m ? 'v' + m[1] : '';
    el.title = m ? 'Version ' + m[1] : '';
    el.hidden = !m;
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

  /*
   * A popup holds still on a phone. Dragging inside a popup where there's nothing to scroll (its
   * buttons, a popup whose content fits, the dimmed page around it) would otherwise hand the
   * drag to the page, and iPhones bounce the whole page, popup and all, even though the page
   * itself can't scroll while a popup is open. So those drags are cancelled. A drag on content
   * that can scroll (the rules on a small screen) goes through, and bounces only that content
   * (.dialog-body in css/style.css). Controls that need a drag of their own (the volume slider,
   * the players' drag grips) are left alone.
   */
  function canScroll(el, stop) {
    for (; el && el !== stop; el = el.parentElement) {
      var cs = window.getComputedStyle(el);
      if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1) return true;
      if (/(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) return true;
    }
    return false;
  }
  function holdPopupsStill() {
    document.addEventListener('touchmove', function (e) {
      var open = document.querySelector('dialog[open]');
      if (!open || e.touches.length > 1) return;          // (two fingers: a pinch, left to the browser)
      var t = e.target;
      if (t.closest && t.closest('input[type=range], .ng-num')) return;
      if (open.contains(t) && t !== open && canScroll(t, open)) return;
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
  }

  /**
   * Tapping or clicking the die in the title gives it a shake: it wobbles for a moment and
   * rattles (one of three dice-shake sounds, never the same one twice running). Just for fun.
   * With reduced motion turned on, only the rattle.
   */
  var lastShake = -1;
  function bindTitleDie() {
    var die = document.querySelector('.brand-die');
    if (!die) return;
    die.addEventListener('click', function () {
      lastShake = lastShake < 0 ? Math.floor(Math.random() * 3)
                                : (lastShake + 1 + Math.floor(Math.random() * 2)) % 3;   // one of the other two
      Sound.play('shake-' + (lastShake + 1));
      die.classList.remove('shaking');
      void die.offsetWidth;                  // start the wobble again if it's still going
      die.classList.add('shaking');
    });
    die.addEventListener('animationend', function () { die.classList.remove('shaking'); });

    // Starlight: tapping the title brightens its glow for a moment (css: .glowing).
    // Doodle: tapping the smiley after the title makes it hop and spin (css: .hopping).
    // A tap while either is still playing is ignored, so it always plays through once.
    var title = document.querySelector('.brand h1');
    if (!title) return;
    title.addEventListener('click', function (e) {
      var theme = document.documentElement.getAttribute('data-theme');
      if (theme === 'starlight') {
        if (!title.classList.contains('glowing')) title.classList.add('glowing');
      } else if (theme === 'doodle' && pastTitleText(title, e.clientX)) {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        if (!title.classList.contains('hopping')) title.classList.add('hopping');
      }
    });
    title.addEventListener('animationend', function (e) {
      if (e.target !== title) return;
      if (e.animationName === 'title-glow-text') title.classList.remove('glowing');
      if (e.animationName === 'smiley-hop') title.classList.remove('hopping');
    });
  }

  /** Whether a click at x is past the end of the title's words, i.e. on Doodle's smiley (drawn after them). */
  function pastTitleText(title, x) {
    var range = document.createRange();
    range.selectNodeContents(title);
    var rects = range.getClientRects();
    return rects.length > 0 && x > rects[rects.length - 1].right;
  }

  /** Open a popup with its heading focused (some browsers ignore autofocus on a heading). */
  function showDialog(d) {
    d.showModal();
    var h2 = d.querySelector('h2');
    if (h2 && document.activeElement !== h2) h2.focus({ preventScroll: true });
  }

  function bind() {
    quietDialogFocus();
    holdPopupsStill();
    showVersion();
    bindTitleDie();
    $('btn-roll').addEventListener('click', onRoll);
    $('btn-bank').addEventListener('click', onBank);
    $('btn-roll').addEventListener('pointerdown', notePressDown);
    $('btn-bank').addEventListener('pointerdown', notePressDown);
    $('btn-new').addEventListener('click', openNewGame);
    bindSettings();
    bindCheatsheet();
    bindMenu();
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
    // The page has been hidden while loading (index.html); show it once this first screen is
    // laid out, two frames later, so nothing half-built flickers into view.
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
