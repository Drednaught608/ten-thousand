/*
 * Ten Thousand: game state machine.
 * The whole state is a plain JSON object so it can be saved to localStorage
 * after every action and restored mid-turn.
 *
 * Turn phases:
 *   ready   - waiting for the first roll of the turn
 *   rolled  - dice are on the table, player selects scoring dice
 *   bust  - the last roll had no scoring dice; turn points are lost
 *   over    - the game has finished
 */
(function (TenK) {
  'use strict';

  var S = TenK.Scoring;
  var VERSION = 1;
  var LOG_MAX = 120;

  function fmt(n) { return Number(n || 0).toLocaleString('en-US'); }

  function isYou(name) { return String(name).trim().toLowerCase() === "you"; }
  /** "Alice's" / "Your" */
  function possessive(name) { return isYou(name) ? "Your" : name + "'s"; }
  /** "Alice wins" / "You win" / "Alice & Bob tie" */
  function winsText(names) {
    if (names.length > 1) return names.join(" & ") + " tie";
    return names[0] + (isYou(names[0]) ? " win" : " wins");
  }

  function newTurn() {
    // sets: what was set aside before each re-roll this turn, for the turn's log entry
    return { points: 0, kept: [], dice: [], selected: [], sets: [], phase: 'ready', rollId: 0, hot: false, rolls: 0 };
  }

  function log(st, text, kind, detail) {
    var e = { text: text, kind: kind || '', at: Date.now() };
    if (detail) e.detail = detail;
    st.log.push(e);
    if (st.log.length > LOG_MAX) st.log.splice(0, st.log.length - LOG_MAX);
  }

  /** "Set aside 1 (100) · 5‑5‑5 (500) · all pointers · 1‑5 (150)" */
  function setsText(sets) {
    if (!sets || !sets.length) return '';
    return 'Set aside ' + sets.map(function (s) {
      return s.hot ? 'all pointers' : s.dice.join('‑') + ' (' + fmt(s.score) + ')';
    }).join(' · ');
  }

  function create(opts) {
    var entry = Number(opts.entry) || 0;
    var st = {
      version: VERSION,
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      startedAt: Date.now(),
      endedAt: null,
      target: Number(opts.target) || 10000,
      entry: entry,
      players: opts.players.map(function (p) {
        return {
          name: p.name, cpu: !!p.cpu, score: 0, onBoard: entry === 0,
          turns: 0, busts: 0, bestTurn: 0
        };
      }),
      current: 0,
      finalRound: null,
      over: false,
      winners: [],
      recorded: false,
      rollSeq: 0,
      turn: newTurn(),
      log: []
    };
    log(st, 'New game: first to ' + fmt(st.target) +
      (entry ? ', with ' + fmt(entry) + ' to get on the board.' : '.'), 'info');
    log(st, possessive(st.players[0].name) + " turn.", 'turn');
    return st;
  }

  function isObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

  /** A save the game can load: the right shape and version (repair() then fixes the details). */
  function isValid(st) {
    return isObject(st) && st.version === VERSION &&
      Array.isArray(st.players) && st.players.length > 0 && st.players.length <= 6 && st.players.every(isObject) &&
      isObject(st.turn) && Array.isArray(st.turn.dice) && typeof st.current === 'number' && Array.isArray(st.log);
  }

  /**
   * Should this tab drop its copy of the game for `saved`, the one in storage? Every save gets a
   * fresh `stamp` (js/app.js), so if the saved stamp isn't the one this tab last saved or loaded,
   * something else (another tab, or this page before it was restored from the back/forward
   * cache) has moved the game on since. Storage is the one true game: acting on the older copy
   * would let a second tab roll again from before a bad roll and overwrite it.
   */
  function supersedes(saved, mine) {
    if (!isValid(saved)) return false;     // nothing usable saved: keep what we have
    if (!mine) return true;                // no game here yet: pick up the saved one
    return saved.id !== mine.id || saved.stamp !== mine.stamp;
  }

  function current(st) { return st.players[st.current]; }

  function selection(st) {
    var t = st.turn;
    var values = t.selected.map(function (i) { return t.dice[i]; });
    var s = values.length ? S.score(values) : 0;
    return { values: values, score: s > 0 ? s : 0, valid: s > 0, empty: values.length === 0 };
  }

  function setSelection(st, indices) {
    if (st.turn.phase !== 'rolled') return false;
    st.turn.selected = indices.filter(function (i, k) { return isIndex(i, st.turn.dice.length) && indices.indexOf(i) === k; })
      .sort(function (a, b) { return a - b; });
    return true;
  }

  /**
   * Click a die. Picking one of three or more of a kind picks all of them,
   * so a whole set is one click. Four or five 1s or 5s are the exception:
   * extra 1s and 5s score the same as singles, so a click picks just three
   * of them (a further click picks one more). Six of a kind is always picked
   * whole, since it scores 10,000. Other dice that score on
   * their own toggle individually (a lone 1 or 5), and a die that only
   * scores in a straight picks the straight. Deselecting takes off just that
   * die, unless what's left no longer scores (two 2s from three): then it
   * keeps the biggest part that still scores on its own.
   */
  function toggle(st, i) {
    var t = st.turn;
    if (st.over || t.phase !== 'rolled' || i < 0 || i >= t.dice.length) return false;
    var sel = t.selected.slice();
    var scoreOf = function (idx) { return idx.length ? S.score(idx.map(function (k) { return t.dice[k]; })) : 0; };
    var next;

    var kind = [];
    t.dice.forEach(function (v, k) { if (v === t.dice[i]) kind.push(k); });

    if (sel.indexOf(i) < 0) {
      var plus = sel.concat([i]);
      if (kind.length >= 3) {
        // Three or more of a kind: pick the whole set (any already picked stay). For four or
        // five 1s or 5s, only up to three: the rest score the same as single 1s or 5s.
        var face = t.dice[i];
        var cap = (face === 1 || face === 5) && kind.length < 6 ? 3 : kind.length;
        var have = kind.filter(function (k) { return sel.indexOf(k) >= 0; }).length;
        next = plus;
        kind.forEach(function (k) {
          if (have + 1 < cap && next.indexOf(k) < 0) { next = next.concat([k]); have++; }
        });
      } else if (scoreOf(plus) > 0) {
        next = plus;
      } else {
        var group = null;
        S.options(t.dice).forEach(function (o) {
          if (o.indices.indexOf(i) < 0) return;
          if (!sel.every(function (k) { return o.indices.indexOf(k) >= 0; })) return;
          if (!group || o.indices.length < group.indices.length ||
            (o.indices.length === group.indices.length && o.score > group.score)) group = o;
        });
        // No scoring group to join: a plain toggle, which shows as an invalid selection.
        next = group ? group.indices.slice() : plus;
      }
    } else {
      var minus = sel.filter(function (k) { return k !== i; });
      if (!minus.length || scoreOf(minus) > 0 || scoreOf(sel) <= 0) {
        next = minus;
      } else {
        // This die held a group together: keep the biggest part that still scores on its own.
        next = [];
        var best = 0;
        for (var mask = 1; mask < (1 << minus.length); mask++) {
          var sub = minus.filter(function (_, b) { return mask & (1 << b); });
          var s = scoreOf(sub);
          if (s > 0 && (sub.length > next.length || (sub.length === next.length && s > best))) { next = sub; best = s; }
        }
      }
    }
    t.selected = next.sort(function (a, b) { return a - b; });
    return true;
  }

  /**
   * The dice that Roll / Bank would set aside right now. Selecting is
   * exclusionary: once you pick dice, only those are kept. With nothing
   * selected, every scoring die is kept automatically (`auto: true`).
   */
  function keep(st) {
    var t = st.turn;
    var none = { indices: [], values: [], score: 0, valid: false, empty: true, auto: false };
    if (st.over || t.phase !== 'rolled') return none;
    if (t.selected.length) {
      var sel = selection(st);
      return { indices: t.selected.slice(), values: sel.values, score: sel.score, valid: sel.valid, empty: false, auto: false };
    }
    var b = S.best(t.dice);
    if (!b) return none;
    return {
      indices: b.indices.slice(),
      values: b.indices.map(function (i) { return t.dice[i]; }),
      score: b.score, valid: true, empty: false, auto: true
    };
  }

  /** True when every die on the table scores, so they can all be set aside for a fresh six. */
  function allPointers(st) {
    var t = st.turn;
    if (st.over || t.phase !== 'rolled') return false;
    var b = S.best(t.dice);
    return !!b && b.indices.length === t.dice.length;
  }

  /** How many dice the next roll would use. */
  function nextRollCount(st) {
    var t = st.turn;
    if (t.phase === 'ready') return 6 - t.kept.length;
    var k = keep(st);
    var left = t.dice.length - (k.valid ? k.indices.length : t.selected.length);
    return left === 0 ? 6 : left;
  }

  function canRoll(st) {
    if (st.over) return false;
    var t = st.turn;
    if (t.phase === 'ready') return true;
    if (t.phase === 'rolled') return keep(st).valid;
    return false;
  }

  function bankInfo(st) {
    var t = st.turn, p = current(st);
    if (st.over || t.phase !== 'rolled') return { ok: false, total: t.points, reason: '' };
    var sel = keep(st);
    if (!sel.valid) {
      return { ok: false, total: t.points, reason: 'Your selection includes dice that don’t score.' };
    }
    var total = t.points + sel.score;
    if (!p.onBoard && total < st.entry) {
      // entry: this reason is only a reminder of the opening minimum (help text can hide it).
      return { ok: false, total: total, reason: 'You need ' + fmt(st.entry) + ' in a single turn to get on the board.', entry: true };
    }
    return { ok: true, total: total, reason: '' };
  }

  /**
   * Set aside the kept dice (see keep()) and roll the rest.
   * Returns { freshSix, bust, allPointers } or null:
   *   freshSix    - every die had been set aside, so all six were rolled again
   *   allPointers - every die in this new roll scores
   */
  function roll(st, rng) {
    if (!canRoll(st)) return null;
    var t = st.turn, info = { freshSix: false, bust: false, allPointers: false };

    if (t.phase === 'rolled') {
      var sel = keep(st);
      t.points += sel.score;
      t.kept = t.kept.concat(sel.values);
      if (!t.sets) t.sets = [];
      t.sets.push({ dice: sel.values.slice().sort(function (a, b) { return a - b; }), score: sel.score });
      if (t.kept.length >= 6) {
        t.kept = [];
        info.freshSix = true;
        t.sets.push({ hot: true });
      }
    }
    t.hot = info.freshSix;
    var p = current(st);

    var n = 6 - t.kept.length;
    t.dice = [];
    for (var i = 0; i < n; i++) t.dice.push(1 + Math.floor(rng() * 6));
    t.selected = [];
    st.rollSeq += 1;
    t.rollId = st.rollSeq;
    t.rolls += 1;

    if (!S.hasScore(t.dice)) {
      t.phase = 'bust';
      info.bust = true;
      log(st, 'Bust! ' + p.name + ' rolled ' + t.dice.join('‑') +
        (t.points ? ' and lost ' + fmt(t.points) + '.' : '.'), 'bust', setsText(t.sets));
    } else {
      t.phase = 'rolled';
      info.allPointers = allPointers(st);
    }
    return info;
  }

  function finish(st) {
    st.over = true;
    st.endedAt = Date.now();
    var max = -1;
    st.players.forEach(function (p) { if (p.score > max) max = p.score; });
    st.winners = [];
    st.players.forEach(function (p, i) { if (p.score === max) st.winners.push(i); });
    st.turn = newTurn();
    st.turn.phase = 'over';
    var names = st.winners.map(function (i) { return st.players[i].name; });
    if (st.players.length === 1) {
      var turns = st.players[0].turns;
      log(st, names[0] + ' reached ' + fmt(st.target) + ' in ' + turns + (turns === 1 ? ' turn!' : ' turns!'), 'win');
    } else {
      log(st, winsText(names) + ' with ' + fmt(max) + '!', 'win');
    }
  }

  function advance(st) {
    var n = st.players.length;
    if (st.finalRound) {
      var rem = st.finalRound.remaining;
      var k = rem.indexOf(st.current);
      if (k >= 0) rem.splice(k, 1);
      var next = st.current, tries = 0;
      // Next player round the table who still has their last turn (at most once round).
      do { next = (next + 1) % n; } while (rem.indexOf(next) < 0 && ++tries < n);
      if (rem.indexOf(next) < 0) { finish(st); return; }   // nobody left (or a broken list)
      st.current = next;
    } else {
      st.current = (st.current + 1) % n;
    }
    st.turn = newTurn();
    log(st, (st.finalRound ? 'Final turn: ' : '') + possessive(current(st).name) + " turn.", 'turn');
  }

  function bank(st) {
    var info = bankInfo(st);
    if (!info.ok) return null;
    var p = current(st), t = st.turn, sel = keep(st);
    if (!t.sets) t.sets = [];
    t.sets.push({ dice: sel.values.slice().sort(function (a, b) { return a - b; }), score: sel.score });
    p.score += info.total;
    p.onBoard = true;
    p.turns += 1;
    if (info.total > p.bestTurn) p.bestTurn = info.total;
    log(st, p.name + ' banked ' + fmt(info.total) + ' → ' + fmt(p.score) + '.', 'bank', setsText(t.sets));

    var res = { banked: info.total, finalTriggered: false, player: p.name };
    if (!st.finalRound && p.score >= st.target) {
      if (st.players.length === 1) { finish(st); return res; }
      st.finalRound = {
        trigger: st.current,
        remaining: st.players.map(function (_, i) { return i; }).filter(function (i) { return i !== st.current; })
      };
      res.finalTriggered = true;
      log(st, p.name + ' reached ' + fmt(st.target) + '! Everyone else gets one last turn.', 'final');
    }
    advance(st);
    return res;
  }

  function endBust(st) {
    if (st.over || st.turn.phase !== 'bust') return false;
    var p = current(st);
    p.turns += 1;
    p.busts += 1;
    advance(st);
    return true;
  }

  function isDie(v) { return v === 1 || v === 2 || v === 3 || v === 4 || v === 5 || v === 6; }

  /** A real position in a list of n things (a player, a die). Not "0"-ish values like [] or "". */
  function isIndex(i, n) { return typeof i === 'number' && i % 1 === 0 && i >= 0 && i < n; }

  /** A whole number of 0 or more (scores, counts): anything else in a save becomes 0. */
  function count(v) {
    var n = Number(v);
    return isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  }

  /**
   * Bring a loaded save back to a consistent state. The turn phase is
   * re-derived from the dice on the table rather than trusted, so a save
   * taken mid-turn (e.g. sitting on a bust) reloads exactly as it was played.
   * Returns a list of what was fixed (empty when the save was already sound).
   */
  function repair(st) {
    var fixes = [];
    var n = st.players.length;

    if (typeof st.id !== 'string' || !st.id) { st.id = Date.now().toString(36) + 'r'; fixes.push('id'); }
    st.target = count(st.target) || 10000;
    st.entry = count(st.entry);
    if (st.over !== true && st.over !== false) { st.over = false; fixes.push('over'); }
    var trigger = isObject(st.finalRound) ? st.finalRound.trigger : null;
    if (st.finalRound != null && !isIndex(trigger, n)) {
      st.finalRound = null;
      fixes.push('final round');
    }
    var winners = Array.isArray(st.winners) ? st.winners : [];
    st.winners = winners.filter(function (i, k) { return isIndex(i, n) && winners.indexOf(i) === k; });
    // The log and the turn's set-aside notes are only text, but a broken entry would stop the
    // page drawing (or the next bank), so those are dropped.
    st.log = st.log.filter(function (e) { return isObject(e) && typeof e.text === 'string'; });
    st.players.forEach(function (p, i) {
      if (typeof p.name !== 'string' || !p.name) p.name = 'Player ' + (i + 1);
      p.cpu = !!p.cpu;
      ['score', 'turns', 'busts', 'bestTurn'].forEach(function (k) {
        var v = count(p[k]);
        if (v !== p[k]) { p[k] = v; fixes.push(k); }
      });
      if (p.score > 0 && !p.onBoard) { p.onBoard = true; fixes.push('on board'); }
      if (st.entry === 0) p.onBoard = true;
    });
    if (!isIndex(st.current, n)) { st.current = 0; fixes.push('current player'); }

    var t = st.turn;
    t.points = count(t.points);
    t.rolls = count(t.rolls);
    t.kept = Array.isArray(t.kept) ? t.kept.filter(isDie) : [];
    t.sets = (Array.isArray(t.sets) ? t.sets : []).filter(function (s) {
      return isObject(s) && (s.hot === true || (Array.isArray(s.dice) && s.dice.every(isDie)));
    });
    var dice = t.dice.filter(isDie);
    if (dice.length !== t.dice.length || dice.length > 6) { fixes.push('dice'); t.dice = dice.slice(0, 6); }
    if (t.kept.length + t.dice.length > 6) { t.kept = t.kept.slice(0, 6 - t.dice.length); fixes.push('kept dice'); }
    var sel = Array.isArray(t.selected) ? t.selected : [];
    t.selected = sel.filter(function (i, k) { return isIndex(i, t.dice.length) && sel.indexOf(i) === k; })
      .sort(function (a, b) { return a - b; });

    // Final round bookkeeping
    if (st.finalRound) {
      var trig = st.finalRound.trigger;
      var rem = Array.isArray(st.finalRound.remaining) ? st.finalRound.remaining : [];
      st.finalRound.remaining = rem.filter(function (i, k) { return isIndex(i, n) && i !== trig && rem.indexOf(i) === k; });
      if (!st.over && !st.finalRound.remaining.length) { finish(st); fixes.push('finished game'); }
      else if (!st.over && st.finalRound.remaining.indexOf(st.current) < 0) {
        st.current = st.finalRound.remaining[0];
        st.turn = t = newTurn();
        fixes.push('final round turn');
      }
    }

    // Turn phase
    if (st.over) {
      if (t.phase !== 'over') { st.turn = t = newTurn(); t.phase = 'over'; fixes.push('phase'); }
      if (!st.winners.length) {
        var max = Math.max.apply(null, st.players.map(function (p) { return p.score; }));
        st.players.forEach(function (p, i) { if (p.score === max) st.winners.push(i); });
      }
    } else if (!t.dice.length) {
      // No dice on the table only happens at the start of a turn.
      if (t.phase !== 'ready' || t.kept.length || t.points) { st.turn = t = newTurn(); fixes.push('turn reset'); }
    } else {
      var should = S.hasScore(t.dice) ? 'rolled' : 'bust';
      if (t.phase !== should) { t.phase = should; fixes.push('phase'); }
      if (should === 'bust') t.selected = [];
    }

    st.rollSeq = Math.max(Number(st.rollSeq) || 0, Number(t.rollId) || 0);
    return fixes;
  }

  function summary(st) {
    return {
      id: st.id,
      date: st.endedAt || Date.now(),
      target: st.target,
      entry: st.entry,
      players: st.players.map(function (p) {
        return { name: p.name, cpu: p.cpu, score: p.score, turns: p.turns, bestTurn: p.bestTurn, busts: p.busts };
      }),
      winners: st.winners.map(function (i) { return st.players[i].name; })
    };
  }

  TenK.Game = {
    create: create,
    isValid: isValid,
    supersedes: supersedes,
    current: current,
    selection: selection,
    keep: keep,
    allPointers: allPointers,
    setSelection: setSelection,
    toggle: toggle,
    nextRollCount: nextRollCount,
    canRoll: canRoll,
    bankInfo: bankInfo,
    roll: roll,
    bank: bank,
    endBust: endBust,
    repair: repair,
    summary: summary,
    possessive: possessive,
    winsText: winsText,
    fmt: fmt
  };
})(window.TenK = window.TenK || {});
