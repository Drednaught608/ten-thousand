#!/usr/bin/env node
/*
 * Ten Thousand: tests. No npm or packages needed, just Node.js:
 *
 *     node tests/run.js
 *
 * Loads the game's classic scripts into a stand-in `window`, the same way the
 * page does, and checks the scoring rules, turn logic, dice selection, save
 * repair and dev-mode storage. It also plays 300 computer-only games, saving
 * and reloading the state at every step, checks that reloading can't undo a
 * roll or a bust, that a second tab can't overwrite the game, and loads
 * thousands of randomly damaged saves. Exits with code 1 if anything fails.
 *
 * For a longer hunt through damaged saves:
 *
 *     FUZZ_RUNS=50000 FUZZ_SEED=42 node tests/run.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

/** Load js/<name>.js files fresh into a new `window`, returning window.TenK. */
function load(files, win) {
  global.window = win || {};
  for (const f of files) {
    const file = path.join(ROOT, 'js', f + '.js');
    delete require.cache[require.resolve(file)];
    require(file);
  }
  return global.window.TenK;
}

let passed = 0, failed = 0, section = '';
function describe(name, fn) { section = name; fn(); }
function eq(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { passed++; return; }
  failed++;
  console.log('FAIL [' + section + '] ' + name + '\n  got:  ' + g + '\n  want: ' + w);
}

const { Scoring: S, Game: G, AI } = load(['scoring', 'game', 'ai']);

/** An rng that rolls the given faces in order (and repeats them). */
const rngOf = seq => { let i = 0; return () => (seq[i++ % seq.length] - 1) / 6 + 0.01; };
/** A one-player game with `dice` just rolled. */
function table(dice) {
  const st = G.create({ players: [{ name: 'A' }], target: 10000, entry: 0 });
  G.roll(st, rngOf(dice));
  return st;
}

// ---------------------------------------------------------------- scoring

describe('scoring', () => {
  eq('single 1', S.score([1]), 100);
  eq('single 5', S.score([5]), 50);
  eq('a 2 alone does not score', S.score([2]), -1);
  eq('three 1s', S.score([1, 1, 1]), 1000);
  eq('three 2s', S.score([2, 2, 2]), 200);
  eq('four 2s', S.score([2, 2, 2, 2]), 250);
  eq('five 2s', S.score([2, 2, 2, 2, 2]), 300);
  eq('four 4s', S.score([4, 4, 4, 4]), 450);
  eq('four 5s', S.score([5, 5, 5, 5]), 550);
  eq('five 5s', S.score([5, 5, 5, 5, 5]), 600);
  eq('six 6s', S.score([6, 6, 6, 6, 6, 6]), 10000);
  eq('six 2s', S.score([2, 2, 2, 2, 2, 2]), 10000);
  eq('six 1s', S.score([1, 1, 1, 1, 1, 1]), 10000);
  eq('four 1s are three 1s + a single', S.score([1, 1, 1, 1]), 1100);
  eq('five 1s are three 1s + two singles', S.score([1, 1, 1, 1, 1]), 1200);
  eq('four 1s and a 5', S.score([1, 1, 1, 1, 5]), 1150);
  eq('best with four 1s', S.best([1, 1, 1, 1, 2, 3]).score, 1100);
  eq('straight', S.score([3, 1, 2, 6, 5, 4]), 2000);
  eq('best straight', S.best([1, 2, 3, 4, 5, 6]).score, 2000);
  eq('three pairs do not score', S.score([2, 2, 3, 3, 4, 4]), -1);
  eq('three pairs is a bust', S.hasScore([2, 2, 3, 3, 4, 4]), false);
  eq('four and a pair do not all score', S.score([2, 2, 2, 2, 3, 3]), -1);
  eq('pairs of 1s, 5s and 6s', S.score([1, 1, 5, 5, 6, 6]), -1);
  eq('two triples', S.score([2, 2, 2, 3, 3, 3]), 500);
  eq('three 1s and three 5s', S.score([1, 1, 1, 5, 5, 5]), 1500);
  eq('a 1 and a 5', S.score([1, 5]), 150);
  eq('bust', S.hasScore([2, 3, 4, 6, 2, 3]), false);
});

// ---------------------------------------------------------------- turns and the log

describe('log', () => {
  const st = G.create({ players: [{ name: 'A' }, { name: 'B' }], target: 10000, entry: 0 });
  G.roll(st, rngOf([1, 5, 2, 3, 4, 6]));     // a straight
  G.setSelection(st, [0, 1, 2, 3, 4, 5]);    // all pointers
  G.roll(st, rngOf([1, 1, 1, 2, 3, 4]));
  G.setSelection(st, [0, 1, 2]);
  G.roll(st, rngOf([5, 2, 3]));
  G.setSelection(st, [0]);
  G.bank(st);
  const bank = st.log.find(e => e.kind === 'bank');
  eq('no separate set-aside lines', st.log.filter(e => /set aside/.test(e.text)).length, 0);
  eq('bank text', bank.text, 'A banked 3,050 → 3,050.');
  eq('bank detail', bank.detail, 'Set aside 1‑2‑3‑4‑5‑6 (2,000) · all pointers · 1‑1‑1 (1,000) · 5 (50)');

  G.roll(st, rngOf([1, 2, 3, 4, 6, 6]));
  G.setSelection(st, [0]);
  G.roll(st, rngOf([2, 3, 4, 6, 2]));
  eq('bust phase', st.turn.phase, 'bust');
  eq('bust detail', st.log[st.log.length - 1].detail, 'Set aside 1 (100)');
});

describe('keeping dice', () => {
  // With nothing selected, Roll and Bank keep every scoring die.
  const st = G.create({ players: [{ name: 'A' }], target: 10000, entry: 0 });
  G.roll(st, rngOf([1, 5, 2, 3, 4, 4]));
  const k = G.keep(st);
  eq('auto keep', [k.auto, k.indices, k.score], [true, [0, 1], 150]);
  eq('dice left to roll', G.nextRollCount(st), 4);
  const info = G.roll(st, rngOf([5, 5, 5, 1]));
  eq('kept after auto roll', [st.turn.kept, st.turn.points], [[1, 5], 150]);
  eq('all pointers flag', info.allPointers, true);
  eq('all pointers check', G.allPointers(st), true);
  // Selecting is exclusionary: pick only the 1.
  G.setSelection(st, [3]);
  eq('explicit keep', [G.keep(st).auto, G.keep(st).score], [false, 100]);
  G.setSelection(st, []);
  eq('bank keeps everything', G.bankInfo(st).total, 150 + 600);
  G.bank(st);
  eq('banked score', st.players[0].score, 750);
  // Rolling all six again isn't itself flagged as all pointers.
  const st2 = G.create({ players: [{ name: 'A' }], target: 10000, entry: 0 });
  G.roll(st2, rngOf([1, 2, 3, 4, 5, 6]));
  const i2 = G.roll(st2, rngOf([2, 3, 4, 6, 2, 3]));
  eq('fresh six', [i2.freshSix, i2.allPointers, i2.bust], [true, false, true]);
});

// ---------------------------------------------------------------- selecting dice

describe('group selection', () => {
  const click = (st, i) => { G.toggle(st, i); return st.turn.selected.slice(); };
  let st = table([5, 5, 5, 2, 3, 4]);
  eq('a single 5 selects alone', click(st, 0), [0]);
  eq('second 5', click(st, 1), [0, 1]);
  eq('third 5', click(st, 2), [0, 1, 2]);
  eq('deselect one 5', click(st, 1), [0, 2]);

  st = table([3, 2, 3, 4, 3, 6]);
  eq('a 3 selects its group', click(st, 2), [0, 2, 4]);
  eq('and deselects it', click(st, 0), []);

  st = table([3, 5, 3, 4, 3, 6]);
  eq('5 first', click(st, 1), [1]);
  eq('group joins the 5', click(st, 0), [0, 1, 2, 4]);
  eq('group leaves the 5 behind', click(st, 4), [1]);

  st = table([2, 2, 6, 2, 2, 3]);
  eq('smallest group of 2s', click(st, 3), [0, 1, 3]);
  eq('fourth 2 adds alone', click(st, 4), [0, 1, 3, 4]);
  eq('remove one of four', click(st, 0), [1, 3, 4]);
  eq('breaking the triple drops it', click(st, 1), []);

  st = table([4, 2, 6, 1, 5, 3]);
  eq('a 2 selects the straight', click(st, 1), [0, 1, 2, 3, 4, 5]);
  eq('breaking it keeps the 1 and 5', click(st, 5), [3, 4]);
  st = table([4, 2, 6, 1, 5, 3]);
  eq('a 1 in a straight selects alone', click(st, 3), [3]);
  eq('a 6 then completes the straight', click(st, 2), [0, 1, 2, 3, 4, 5]);

  st = table([1, 2, 3, 4, 6, 6]);
  eq('a dead die toggles on', click(st, 1), [1]);
  eq('and off', click(st, 1), []);

  st = table([4, 4, 4, 4, 4, 4]);
  eq('six 4s: smallest group is three', click(st, 5).length, 3);
});

// ---------------------------------------------------------------- loading saves

describe('save repair', () => {
  const st = G.create({ players: [{ name: 'A' }], target: 10000, entry: 0 });
  G.roll(st, rngOf([1, 2, 3, 4, 6, 6]));
  G.setSelection(st, [0]);
  G.roll(st, rngOf([2, 3, 4, 6, 2]));          // bust

  let saved = JSON.parse(JSON.stringify(st));
  saved.turn.phase = 'rolled';
  saved.turn.selected = [0, 9];
  eq('a broken bust save is fixed', G.repair(saved).includes('phase'), true);
  eq('back to bust', saved.turn.phase, 'bust');
  eq('bad selection cleared', saved.turn.selected, []);
  saved = JSON.parse(JSON.stringify(st));
  eq('a sound save needs no fixes', G.repair(saved), []);

  const st2 = table([1, 2, 3, 4, 6, 6]);
  saved = JSON.parse(JSON.stringify(st2));
  saved.turn.phase = 'bust';
  G.repair(saved);
  eq('wrongly marked bust goes back to rolled', saved.turn.phase, 'rolled');
  saved = JSON.parse(JSON.stringify(st2));
  saved.turn.dice = [];
  saved.turn.points = 300;
  G.repair(saved);
  eq('no dice resets the turn', [saved.turn.phase, saved.turn.points], ['ready', 0]);

  const st3 = G.create({ players: [{ name: 'A' }, { name: 'B' }], target: 10000, entry: 0 });
  st3.finalRound = { trigger: 0, remaining: [] };
  st3.players[0].score = 10000;
  st3.current = 1;
  G.repair(st3);
  eq('a finished final round ends the game', [st3.over, st3.winners], [true, [0]]);
});

// ---------------------------------------------------------------- whole games

describe('simulated games', () => {
  let seed = 12345;
  const rng = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; };
  let ok = true;
  for (let g = 0; g < 300 && ok; g++) {
    const n = 1 + (g % 4);
    const st = G.create({ players: Array.from({ length: n }, (_, i) => ({ name: 'P' + i, cpu: true })), target: 10000, entry: 750 });
    let steps = 0;
    while (!st.over && steps < 100000) {
      steps++;
      // Save and reload at every step, as closing the tab would: the reloaded game must be
      // exactly the same, field for field.
      const before = JSON.stringify(st);
      const copy = JSON.parse(before);
      const fixes = G.repair(copy);
      if (fixes.length) { eq('a reload changes nothing (game ' + g + ')', fixes, []); ok = false; break; }
      if (JSON.stringify(copy) !== before) { eq('a reload is exact (game ' + g + ')', JSON.stringify(copy), before); ok = false; break; }
      const t = st.turn;
      if (t.phase === 'ready') { G.roll(st, rng); continue; }
      if (t.phase === 'bust') { G.endBust(st); continue; }
      const d = AI.decide(st);
      G.setSelection(st, d.selected);
      if (d.action === 'bank' && G.bankInfo(st).ok) G.bank(st);
      else if (!G.roll(st, rng)) { eq('the computer is never stuck (game ' + g + ')', JSON.stringify(t), 'a legal move'); ok = false; break; }
    }
    if (!ok) break;
    if (!st.over) { eq('game ' + g + ' finishes', st.over, true); ok = false; break; }
    const top = Math.max(...st.players.map(p => p.score));
    if (st.winners.some(i => st.players[i].score !== top)) { eq('game ' + g + ' winner has the top score', false, true); ok = false; }
  }
  if (ok) passed++;
});

// ---------------------------------------------------------------- reloading can't change a game

/** Save and load, the way closing and reopening the page does. */
function reload(st) {
  const copy = JSON.parse(JSON.stringify(st));
  return { st: copy, fixes: G.repair(copy) };
}

/** Everything a sound game must satisfy, whatever happened before. Returns the broken rules. */
function problems(st) {
  const out = [], t = st.turn, n = st.players.length;
  if (!(st.current >= 0 && st.current < n)) out.push('current player');
  if (t.kept.length + t.dice.length > 6) out.push('more than six dice');
  if (!t.dice.every(v => v >= 1 && v <= 6) || !t.kept.every(v => v >= 1 && v <= 6)) out.push('bad faces');
  if (!t.selected.every(i => i >= 0 && i < t.dice.length)) out.push('selection');
  if (st.players.some(p => !(p.score >= 0))) out.push('score');
  if (st.over) {
    if (t.phase !== 'over' || !st.winners.length) out.push('finished game');
  } else if (!t.dice.length) {
    if (t.phase !== 'ready' || !G.canRoll(st)) out.push('start of turn');
  } else if (t.phase !== (S.hasScore(t.dice) ? 'rolled' : 'bust')) {
    out.push('phase');
  }
  if (st.finalRound && !st.over && st.finalRound.remaining.indexOf(st.current) < 0) out.push('final round turn');
  if (!st.log.every(e => e && typeof e.text === 'string')) out.push('log');
  // And it can actually be played on (or shown as finished) without anything breaking.
  try {
    const s = JSON.parse(JSON.stringify(st));
    if (s.over) {
      const sum = G.summary(s);
      if (sum.winners.some(w => typeof w !== 'string')) out.push('winners');
    } else if (s.turn.phase === 'ready') {
      if (!G.roll(s, () => 0)) out.push('can’t roll');                   // rolls 1s: scores
      else if (!G.bank(s) && G.bankInfo(s).ok) out.push('can’t bank');
    } else if (s.turn.phase === 'bust') {
      if (!G.endBust(s)) out.push('can’t pass');
    } else {
      const d = AI.decide(s);
      G.setSelection(s, d.selected);
      if (!(G.bankInfo(s).ok ? G.bank(s) : G.roll(s, () => 0))) out.push('stuck');
    }
  } catch (e) {
    out.push('throws: ' + e.message);
  }
  return out;
}

describe('reloading', () => {
  // A roll is part of the game as soon as it's made: reloading shows the same dice, and never
  // rolls again.
  let st = G.create({ players: [{ name: 'A' }, { name: 'B' }], target: 10000, entry: 0 });
  G.roll(st, rngOf([1, 5, 2, 3, 4, 6]));
  let r = reload(st);
  eq('rolled dice survive a reload', [r.st.turn.dice, r.st.turn.phase, r.st.turn.rollId], [[1, 5, 2, 3, 4, 6], 'rolled', 1]);
  eq('and nothing needed fixing', r.fixes, []);

  // A bust can't be escaped: after a reload it's still a bust, the turn's points still go,
  // and the only move is to pass the dice.
  st = G.create({ players: [{ name: 'A' }, { name: 'B' }], target: 10000, entry: 0 });
  G.roll(st, rngOf([1, 1, 1, 2, 3, 4]));
  G.setSelection(st, [0, 1, 2]);
  G.roll(st, rngOf([2, 3, 4]));
  eq('a bust', st.turn.phase, 'bust');
  r = reload(st);
  eq('still a bust after a reload', [r.st.turn.phase, r.st.turn.dice, r.st.turn.points], ['bust', [2, 3, 4], 1000]);
  eq('no rolling out of a bust', [G.canRoll(r.st), G.roll(r.st, rngOf([1, 1, 1]))], [false, null]);
  eq('no banking out of a bust', [G.bankInfo(r.st).ok, G.bank(r.st)], [false, null]);
  eq('no picking dice in a bust', G.toggle(r.st, 0), false);
  G.endBust(r.st);
  eq('passing loses the points', [r.st.players[0].score, r.st.players[0].busts, r.st.current], [0, 1, 1]);

  // A save edited to hide a bust (phase or selection changed) is put back.
  r = reload(st);
  r.st.turn.phase = 'rolled';
  r.st.turn.selected = [0];
  G.repair(r.st);
  eq('a bust edited to "rolled" is a bust again', [r.st.turn.phase, r.st.turn.selected], ['bust', []]);

  // Mid-turn: points set aside, a selection made, then a reload.
  st = G.create({ players: [{ name: 'A' }], target: 10000, entry: 0 });
  G.roll(st, rngOf([1, 5, 2, 3, 4, 4]));
  G.setSelection(st, [0]);
  G.roll(st, rngOf([5, 2, 3, 3, 6]));
  G.toggle(st, 0);
  r = reload(st);
  eq('mid-turn reload keeps points, set-aside dice and selection',
    [r.st.turn.points, r.st.turn.kept, r.st.turn.selected, G.bankInfo(r.st).total], [100, [1], [0], 150]);

  // Hot dice: all six set aside, a fresh six rolled.
  st = G.create({ players: [{ name: 'A' }], target: 10000, entry: 0 });
  G.roll(st, rngOf([1, 2, 3, 4, 5, 6]));
  G.roll(st, rngOf([1, 5, 2, 2, 3, 4]));
  r = reload(st);
  eq('hot dice survive a reload', [r.fixes, r.st.turn.kept, r.st.turn.points, r.st.turn.dice.length], [[], [], 2000, 6]);

  // The final round: who still has a turn survives a reload.
  st = G.create({ players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }], target: 1000, entry: 0 });
  G.roll(st, rngOf([1, 1, 1, 2, 3, 4]));
  G.bank(st);
  eq('final round started', [st.finalRound.trigger, st.finalRound.remaining, st.current], [0, [1, 2], 1]);
  r = reload(st);
  eq('final round survives a reload', [r.fixes, r.st.finalRound.remaining, r.st.current], [[], [1, 2], 1]);
  G.roll(r.st, rngOf([2, 3, 4, 6, 2, 3]));
  G.endBust(r.st);
  r = reload(r.st);
  eq('next in the final round after a reload', [r.fixes, r.st.finalRound.remaining, r.st.current], [[], [2], 2]);

  // A finished game stays finished.
  G.roll(r.st, rngOf([2, 3, 4, 6, 2, 3]));
  G.endBust(r.st);
  eq('game over', [r.st.over, r.st.winners], [true, [0]]);
  r = reload(r.st);
  eq('a finished game reloads finished', [r.fixes, r.st.over, r.st.turn.phase, G.canRoll(r.st)], [[], true, 'over', false]);
});

describe('one true game across tabs', () => {
  // The game in storage wins. A tab only acts on its copy if the saved stamp is still the one
  // it wrote or loaded (js/app.js syncFromSave).
  const st = G.create({ players: [{ name: 'A' }], target: 10000, entry: 0 });
  st.stamp = 's1';
  const same = JSON.parse(JSON.stringify(st));
  eq('the same save: carry on', G.supersedes(same, st), false);
  eq('saved again elsewhere: pick that up', G.supersedes(Object.assign({}, same, { stamp: 's2' }), st), true);
  eq('a different game saved: pick that up', G.supersedes(Object.assign({}, same, { id: 'other' }), st), true);
  eq('nothing saved: keep this game', G.supersedes(null, st), false);
  eq('a broken save: keep this game', G.supersedes({ version: 1 }, st), false);
  eq('no game here yet: pick up the saved one', G.supersedes(same, null), true);

  // Two tabs on the same game. Tab A rolls a bust. Tab B, still showing the turn before the
  // roll, tries to roll: it must pick up A's bust instead of rolling again over it.
  let saved = null, stamps = 0;
  const save = s => { s.stamp = 'st' + (++stamps); saved = JSON.stringify(s); };
  const load = () => JSON.parse(saved);
  const act = (tab, fn) => {           // what every action in js/app.js does first
    const s = load();
    if (G.supersedes(s, tab.st)) { G.repair(s); tab.st = s; return false; }
    fn(tab.st); save(tab.st); return true;
  };
  const game = G.create({ players: [{ name: 'A' }, { name: 'B' }], target: 10000, entry: 0 });
  save(game);
  const tabA = { st: load() }, tabB = { st: load() };
  eq('tab A rolls', act(tabA, s => G.roll(s, rngOf([2, 3, 4, 6, 2, 3]))), true);
  eq('tab B can’t roll over it', act(tabB, s => G.roll(s, rngOf([1, 1, 1, 1, 1, 1]))), false);
  eq('tab B now shows the bust', [tabB.st.turn.phase, tabB.st.turn.dice], ['bust', [2, 3, 4, 6, 2, 3]]);
  eq('and the save is still the bust', load().turn.dice, [2, 3, 4, 6, 2, 3]);
  eq('tab A, unaware, is stopped too once B saves', (act(tabB, s => G.endBust(s)), act(tabA, s => G.roll(s, rngOf([1])))), false);
  eq('both tabs agree', JSON.stringify(tabA.st), JSON.stringify(tabB.st));
});

describe('records', () => {
  const local = fakeStorage();
  const St = load(['storage'], { location: { search: '' }, localStorage: local, sessionStorage: fakeStorage() }).Storage;
  St.addGame({ id: 'g1', players: [], winners: [] });
  St.addGame({ id: 'g1', players: [], winners: [] });
  St.addGame({ id: 'g2', players: [], winners: [] });
  eq('a game is only recorded once', St.loadRecords().games.map(g => g.id), ['g2', 'g1']);
  eq('the session key is shared for other tabs to watch', St.sessionKey, 'tenthousand.session.v1');
});

describe('damaged saves', () => {
  // Saves knocked about at random: each one either loads as a sound, playable game (and
  // loading it again changes nothing), or is refused so a fresh game starts. Never anything
  // in between.
  let seed = Number(process.env.FUZZ_SEED) || 777;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; };
  const pick = a => a[Math.floor(rnd() * a.length)];
  const junk = () => pick([undefined, null, -1, 0, 1, 2.5, 7, 99, '', 'x', '3', true, [], [9, 9], {}, NaN]);
  const base = [];
  {
    const st = G.create({ players: [{ name: 'A' }, { name: 'B', cpu: true }], target: 2500, entry: 300 });
    const r = () => rnd();
    for (let i = 0; i < 400 && !st.over; i++) {
      base.push(JSON.stringify(st));
      if (st.turn.phase === 'ready') G.roll(st, r);
      else if (st.turn.phase === 'bust') G.endBust(st);
      else { const d = AI.decide(st); G.setSelection(st, d.selected); if (d.action === 'bank' && G.bankInfo(st).ok) G.bank(st); else G.roll(st, r); }
    }
  }
  const paths = [
    s => s.turn, s => s, s => Array.isArray(s.players) && s.players[0], s => s.finalRound || s
  ];
  let loaded = 0, refused = 0, bad = null;
  for (let k = 0, runs = Number(process.env.FUZZ_RUNS) || 3000; k < runs && !bad; k++) {
    const st = JSON.parse(pick(base));
    for (let m = 1 + Math.floor(rnd() * 3); m > 0; m--) {
      const obj = pick(paths)(st);
      if (!obj || typeof obj !== 'object') continue;   // an earlier change already replaced it
      const keys = Object.keys(obj);
      if (!keys.length) continue;
      const key = pick(keys);
      if (rnd() < 0.3 && Array.isArray(obj[key])) obj[key].push(junk());
      else obj[key] = junk();
    }
    if (!G.isValid(st)) { refused++; continue; }
    let fixes;
    try { fixes = G.repair(st); } catch (e) { refused++; continue; }   // the app starts fresh
    const p = problems(st);
    const again = G.repair(JSON.parse(JSON.stringify(st)));
    if (p.length || again.length) bad = { problems: p, second: again, save: st };
    else loaded++;
  }
  eq('every damaged save loads sound or is refused', bad, null);

  // Found by the hunt above: [] counts as 0 in a plain >= check, so a final round listing
  // [1, []] as still to play made passing the turn search for player [] forever.
  const hung = G.create({ players: [{ name: 'A' }, { name: 'B' }], target: 1000, entry: 0 });
  hung.players[0].score = 1500;
  hung.current = 1;
  hung.finalRound = { trigger: 0, remaining: [1, []] };
  hung.turn.selected = [[], '0'];
  const hungFixes = G.repair(hung);
  eq('junk in "still to play" is dropped', hung.finalRound.remaining, [1]);
  eq('junk in a selection is dropped', hung.turn.selected, []);
  G.roll(hung, rngOf([2, 3, 4, 6, 2, 3]));
  G.endBust(hung);
  eq('and the game ends instead of hanging', [hungFixes.length >= 0, hung.over, hung.winners], [true, true, [0]]);
  eq('most damaged saves still load', loaded > 1000, true);
});

// ---------------------------------------------------------------- storage and ?dev mode

function fakeStorage() {
  const data = {};
  return {
    get length() { return Object.keys(data).length; },
    key: i => Object.keys(data)[i] || null,
    getItem: k => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: k => { delete data[k]; },
    dump: () => Object.assign({}, data)
  };
}

describe('storage', () => {
  const local = fakeStorage(), session = fakeStorage();
  local.setItem('tenthousand.sound.v1', 'off');
  let St = load(['storage'], { location: { search: '' }, localStorage: local, sessionStorage: session }).Storage;
  eq('normal mode', St.devMode, false);
  St.saveSettings({ a: 1 });
  eq('normal mode saves to localStorage', local.getItem('tenthousand.settings.v1'), '{"a":1}');
  eq('and reads from it', St.getItem('tenthousand.sound.v1'), 'off');
  eq('resetDev does nothing outside dev mode', St.resetDev(), false);
  eq('localStorage untouched by resetDev', Object.keys(local.dump()).length, 2);

  // Settings (computer speed) have their own key, apart from the last new-game setup.
  eq('no settings yet', St.loadPrefs(), null);
  St.savePrefs({ cpuSpeed: 'fast' });
  eq('settings saved', [St.loadPrefs(), local.getItem('tenthousand.prefs.v1')], [{ cpuSpeed: 'fast' }, '{"cpuSpeed":"fast"}']);
  local.setItem('tenthousand.prefs.v1', '[1,2]');
  eq('damaged settings load as none', St.loadPrefs(), null);
});

describe('dev mode storage', () => {
  const local = fakeStorage(), session = fakeStorage();
  local.setItem('tenthousand.session.v1', '{"real":true}');
  session.setItem('other.project', 'keep');
  const before = JSON.stringify(local.dump());
  let St = load(['storage'], { location: { search: '?dev' }, localStorage: local, sessionStorage: session }).Storage;
  eq('dev mode on', [St.devMode, St.devStore], [true, 'session']);
  eq('does not load the real game', St.loadSession(), null);
  St.saveSession({ dev: 1 });
  St.addGame({ id: 'g1', players: [], winners: [] });
  St.setItem('tenthousand.sound.v1', '33');
  St.savePrefs({ cpuSpeed: 'fast' });
  eq('dev settings go to sessionStorage', [session.getItem('tenthousand.sound.v1'), St.loadPrefs()], ['33', { cpuSpeed: 'fast' }]);
  eq('dev saves go to sessionStorage', JSON.parse(session.getItem('tenthousand.session.v1')), { dev: 1 });
  eq('localStorage never touched', JSON.stringify(local.dump()), before);

  // A reload keeps the dev game.
  St = load(['storage'], { location: { search: '?dev' }, localStorage: local, sessionStorage: session }).Storage;
  eq('dev game survives a reload', St.loadSession(), { dev: 1 });

  // Reset wipes only the game's own keys, then ignores late saves until the reload.
  St.resetDev();
  eq('reset clears dev keys', Object.keys(session.dump()), ['other.project']);
  St.saveSession({ late: 1 });
  eq('saves after reset are ignored', session.getItem('tenthousand.session.v1'), null);
  eq('localStorage still untouched', JSON.stringify(local.dump()), before);

  // ?dev=0 is normal mode.
  St = load(['storage'], { location: { search: '?dev=0' }, localStorage: local, sessionStorage: fakeStorage() }).Storage;
  eq('?dev=0 is normal mode', St.devMode, false);
});

// ---------------------------------------------------------------- Wi-Fi multiplayer rules

describe('multiplayer rules', () => {
  const local = fakeStorage();
  const page = () => ({ location: { search: '' }, localStorage: local, sessionStorage: fakeStorage() });
  let MP = load(['storage', 'mp'], page()).MP;

  // Each device has an id that stays the same (so it gets its own seat back after a reload).
  const id = MP.me();
  eq('a device id is made', /^[a-z0-9]{6,24}$/.test(id), true);
  MP = load(['storage', 'mp'], page()).MP;
  eq('and kept', MP.me(), id);
  const devTabA = load(['storage', 'mp'], { location: { search: '?dev' }, localStorage: local, sessionStorage: fakeStorage() }).MP.me();
  const devTabB = load(['storage', 'mp'], { location: { search: '?dev' }, localStorage: local, sessionStorage: fakeStorage() }).MP.me();
  eq('dev tabs are separate devices', [devTabA !== devTabB, devTabA !== id], [true, true]);

  // A game with the host (h) playing seat 0, a guest (g) seat 1, and a computer.
  const st = G.create({ players: [{ name: 'Hana' }, { name: 'Gus' }, { name: 'Opal', cpu: true }], target: 10000, entry: 0 });
  st.mp = { hostId: 'h', owners: ['h', 'g', null], standIn: [] };
  eq('owners', [MP.ownerOf(st, 0), MP.ownerOf(st, 1), MP.ownerOf(st, 2)], ['h', 'g', null]);
  eq('seats of a device', [MP.seatsOf(st, 'g'), MP.seatsOf(st, 'nobody')], [[1], []]);
  eq('the host may roll on its turn', MP.mayMove(st, 'h', { type: 'roll' }), true);
  eq('a guest may not move on the host’s turn', MP.mayMove(st, 'g', { type: 'roll' }), false);
  st.current = 1;
  eq('a guest may move on its own turn', [MP.mayMove(st, 'g', { type: 'bank' }), MP.mayMove(st, 'g', { type: 'toggle', i: 3 })], [true, true]);
  eq('but not on someone else’s behalf', MP.mayMove(st, 'h', { type: 'roll' }), false);
  eq('no die outside 0-5', [MP.mayMove(st, 'g', { type: 'toggle', i: 6 }), MP.mayMove(st, 'g', { type: 'toggle', i: 1.5 })], [false, false]);
  eq('no rigged dice from a guest', MP.mayMove(st, 'g', { type: 'roll', faces: [1, 1, 1] }), false);
  eq('no computer-only or made-up moves', [MP.mayMove(st, 'g', { type: 'select', sel: [0] }), MP.mayMove(st, 'g', { type: 'win' }), MP.mayMove(st, 'g', null)], [false, false, false]);
  st.mp.standIn[1] = true;
  eq('the computer standing in: the seat is the computer’s', [MP.isCpuSeat(st, 1), MP.mayMove(st, 'g', { type: 'roll' })], [true, false]);
  st.mp.standIn[1] = false;
  st.current = 2;
  eq('nobody moves for a computer player', [MP.isCpuSeat(st, 2), MP.mayMove(st, 'h', { type: 'roll' })], [true, false]);
  st.current = 1;
  st.over = true;
  eq('nobody moves once it’s over', MP.mayMove(st, 'g', { type: 'roll' }), false);

  // Updates are numbered: only newer ones count.
  eq('newer updates', [MP.isNewer(null, 1), MP.isNewer(3, 4), MP.isNewer(4, 4), MP.isNewer(5, 4), MP.isNewer(1, 'x')], [true, true, false, false, false]);
  // A listing goes stale when its host stops refreshing it.
  eq('fresh listings', [MP.isFresh({ at: 1000 }, 50000), MP.isFresh({ at: 1000 }, 200000), MP.isFresh(null, 1)], [true, false, false]);

  // The lobby: people join once (again is a rename), up to six; leaving keeps the computers.
  const lobby = { players: [{ name: 'Hana', cpu: false, owner: 'h' }], target: 10000, entry: 750 };
  eq('join', MP.lobbyJoin(lobby, 'g', 'Gus'), 'ok');
  MP.lobbyJoin(lobby, 'g', 'Gussie');
  eq('joining again renames', lobby.players.map(p => p.name), ['Hana', 'Gussie']);
  lobby.players.push({ name: 'Opal', cpu: true, owner: null });
  for (const d of ['a', 'b', 'c']) MP.lobbyJoin(lobby, d, d);
  eq('six players', lobby.players.length, 6);
  eq('a seventh is turned away', MP.lobbyJoin(lobby, 'z', 'Zed'), 'full');
  MP.lobbyLeave(lobby, 'g');
  eq('leaving', lobby.players.map(p => p.name), ['Hana', 'Opal', 'a', 'b', 'c']);
  const s = MP.lobbySetup(lobby);
  eq('the lobby starts a game', [s.setup.players.map(p => p.cpu), s.owners, s.setup.target, s.setup.entry],
    [[false, true, false, false, false], ['h', null, 'a', 'b', 'c'], 10000, 750]);
});

// ---------------------------------------------------------------- sound start-up

/**
 * Load js/sound.js against a stand-in Web Audio. `strict`: the browser only lets sound start
 * after a tap (Safari, iPhones); otherwise it may start by itself (Chrome on a site you've
 * played before). Returns the Sound API, a list of sounds actually started, and tap().
 */
function soundPage({ strict, muted, stored, touch }) {
  const started = [], listeners = {}, gains = [], contexts = [];
  let gesture = false;
  class FakeCtx {
    constructor() {
      this.state = strict && !gesture ? 'suspended' : 'running'; this.destination = {}; this.on = [];
      contexts.push(this);
    }
    resume() { if (gesture && this.state !== 'closed') this.state = 'running'; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    addEventListener(type, fn) { if (type === 'statechange') this.on.push(fn); }
    set(state) { this.state = state; this.on.forEach(fn => fn()); }   // the system changing it
    decodeAudioData(buf, ok) { ok({ fake: true }); }
    createBuffer() { return {}; }
    createGain() { const g = { gain: { value: 1 }, connect(to) { g.to = to; } }; gains.push(g); return g; }
    createBufferSource() {
      const ctx = this;
      return { connect() {}, stop() { this.stopped = true; }, start(when, from) { if (this.buffer && this.buffer.fake) started.push({ ctxState: ctx.state, src: this, from: from || 0 }); } };
    }
  }
  global.document = { hidden: false, addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); } };
  const local = fakeStorage();
  if (muted) local.setItem('tenthousand.sound.v1', 'off');
  if (stored != null) local.setItem('tenthousand.sound.v1', stored);
  const win = { location: { search: '' }, localStorage: local, sessionStorage: fakeStorage(),
    AudioContext: FakeCtx, OfflineAudioContext: class { decodeAudioData(buf, ok) { ok({ fake: true }); } }, atob: s => Buffer.from(s, 'base64').toString('binary'),
    navigator: { maxTouchPoints: touch ? 5 : 0 } };
  win.TenK = { SoundData: { pass: 'AAAA', bust: 'AAAA', 'roll-2': 'AAAA', 'roll-6': 'AAAA', 'twinkle-2': 'AAAA' } };
  const T = load(['storage', 'sound'], win);
  const tap = async () => {
    gesture = true;
    (listeners.pointerdown || []).forEach(fn => fn());
    await Promise.resolve(); await Promise.resolve();
    gesture = false;
  };
  // The master volume: the gain connected straight to the speakers.
  const master = () => gains.find(g => g.to && !gains.includes(g.to));
  // The game going to the background and coming back (the home screen, another app or tab).
  const away = () => {
    document.hidden = true; (listeners.visibilitychange || []).forEach(fn => fn());
    document.hidden = false; (listeners.visibilitychange || []).forEach(fn => fn());
  };
  return { Sound: T.Sound, started, tap, local, master, away, contexts };
}

(async () => {
  // A browser that allows it: sound works from the moment the page opens, with no tap, so a
  // game reloaded on the computer's turn has its sounds.
  let p = soundPage({ strict: false });
  eq('allowed: running before any tap', p.Sound.state(), 'running');
  p.Sound.play('roll-6');
  eq('allowed: the computer’s first roll is heard', p.started.length, 1);

  // A strict browser: nothing can play until a tap. Sounds asked for before it are skipped,
  // not saved up, so the first tap doesn't set off a pile of old sounds at once.
  p = soundPage({ strict: true });
  eq('strict: waiting for a tap', p.Sound.state(), 'suspended');
  p.Sound.play('roll-6'); p.Sound.play('bust'); p.Sound.play('pass');
  eq('strict: nothing plays before the tap', p.started.length, 0);
  await p.tap();
  eq('strict: the tap starts it', p.Sound.state(), 'running');
  eq('strict: and the skipped sounds stay skipped', p.started.length, 0);
  p.Sound.play('pass');
  eq('strict: sounds play after the tap', p.started.length, 1);

  // Muted: no audio is set up at all until sound is turned back on.
  p = soundPage({ strict: false, muted: true });
  eq('muted: nothing set up', p.Sound.state(), 'none');
  p.Sound.play('pass');
  eq('muted: silent', p.started.length, 0);
  p.Sound.setMuted(false);
  p.Sound.play('pass');
  eq('unmuted: plays', [p.Sound.state(), p.started.length], ['running', 1]);

  // Volume: saves from before the volume levels ('on'/'off') still load.
  eq('old "on" is full volume', soundPage({ stored: 'on' }).Sound.volume(), 100);
  eq('old "off" is muted', [soundPage({ stored: 'off' }).Sound.volume(), soundPage({ stored: 'off' }).Sound.isMuted()], [0, true]);
  eq('a saved level loads', soundPage({ stored: '42' }).Sound.volume(), 42);
  eq('a damaged save is full volume', [soundPage({ stored: 'loud' }).Sound.volume(), soundPage({ stored: '-5' }).Sound.volume(), soundPage({ stored: '999' }).Sound.volume()], [100, 100, 100]);

  // The header button: high, medium, low, mute, high again.
  p = soundPage({ strict: false });
  const steps = [];
  for (let i = 0; i < 5; i++) steps.push([p.Sound.stepVolume(), p.Sound.level()]);
  eq('steps: high, medium, low, mute, high', steps, [[66, 2], [33, 1], [0, 0], [100, 3], [66, 2]]);
  eq('the level is saved', p.local.getItem('tenthousand.sound.v1'), '66');

  // A level set with the slider steps down to the next level below it.
  p.Sound.setVolume(85); eq('85 is high', p.Sound.level(), 3);
  p.Sound.stepVolume(); eq('85 steps to medium', p.Sound.volume(), 66);
  p.Sound.setVolume(50); p.Sound.stepVolume(); eq('50 steps to low', p.Sound.volume(), 33);
  p.Sound.setVolume(10); p.Sound.stepVolume(); eq('10 steps to mute', p.Sound.volume(), 0);
  p.Sound.setVolume(250); eq('out of range is clamped', p.Sound.volume(), 100);

  // Every sound goes through one master gain that follows the volume, playing sounds included.
  p = soundPage({ strict: false });
  eq('full volume: master at 1', p.master().gain.value, 1);
  p.Sound.setVolume(50);
  eq('half on the slider is quieter than half', p.master().gain.value, 0.25);
  p.Sound.setVolume(0);
  p.Sound.play('pass');
  eq('volume 0 is silent', p.started.length, 0);
  p.Sound.setVolume(33);
  p.Sound.play('pass');
  eq('back on, it plays', p.started.length, 1);

  // Another tab changed the volume.
  p.local.setItem('tenthousand.sound.v1', '77');
  p.Sound.reload();
  eq('reload picks up the other tab', [p.Sound.volume(), p.master().gain.value.toFixed(4)], [77, (0.77 * 0.77).toFixed(4)]);

  // The volume preview: the dice from just before they hit (no hand rattle first), one at a time.
  p = soundPage({ strict: false });
  p.Sound.preview();
  eq('preview: plays at once, from the first hit', [p.started.length, p.started[0].from], [1, 0.36]);
  p.Sound.preview();
  eq('preview: a new one cuts off the last', [p.started.length, p.started[0].src.stopped, !!p.started[1].src.stopped], [2, true, false]);
  p.Sound.setVolume(0);
  p.Sound.preview();
  eq('preview: muted is silent, and stops the last one', [p.started.length, p.started[1].src.stopped], [2, true]);
  p.Sound.play('pass');
  p.Sound.setVolume(66);
  p.Sound.play('pass');
  eq('play still starts sounds from the beginning', p.started[p.started.length - 1].from, 0);

  // The Starlight moon's easter egg: its twinkles play like any other sound, and all three are in
  // the bundle that ships.
  const before = p.started.length;
  p.Sound.play('twinkle-2');
  eq('a moon twinkle plays', p.started.length, before + 1);
  const bundle = fs.readFileSync(path.join(__dirname, '..', 'sounds', 'sounds.js'), 'utf8');
  eq('all three twinkles are bundled', ['twinkle-1', 'twinkle-2', 'twinkle-3'].map(n => bundle.includes("'" + n + "': '")), [true, true, true]);

  // ---------------------------------------------------------------- Wi-Fi network layer
  section = 'network';
  const Net = load(['net'], { crypto: require('crypto').webcrypto, location: { protocol: 'http:' } }).Net;
  const M = Net._mqtt;
  // MQTT's packet lengths: 7 bits a byte.
  eq('lengths round-trip', [0, 127, 128, 16383, 16384, 2097151].map(n => M.decodeLength(M.encodeLength(n), 0).value),
    [0, 127, 128, 16383, 16384, 2097151]);
  eq('length sizes', [0, 127, 128, 16384].map(n => M.encodeLength(n).length), [1, 1, 2, 3]);
  eq('a cut-off length waits for more', M.decodeLength([0x80], 0), null);
  // A publish goes out and comes back the same, retained flag, UTF-8 topic, binary payload and all.
  const payload = new Uint8Array([0, 1, 2, 250, 255]);
  const pub = M.encodePublish('tenthousand/v1/ab/games/é', payload, true);
  let got = new M.Parser().push(pub);
  eq('publish round-trip', [got.length, got[0].type, got[0].topic, Array.from(got[0].payload), got[0].retain],
    [1, 'publish', 'tenthousand/v1/ab/games/é', [0, 1, 2, 250, 255], true]);
  // Several packets in one frame, and one packet split over frames.
  const connack = new Uint8Array([0x20, 2, 0, 0]), pingresp = new Uint8Array([0xd0, 0]);
  const both = new Uint8Array([...connack, ...pub, ...pingresp]);
  eq('packets in one frame', new M.Parser().push(both).map(p => p.type), ['connack', 'publish', 'pingresp']);
  const parser = new M.Parser();
  const first = parser.push(both.subarray(0, 7)), rest = parser.push(both.subarray(7));
  eq('a packet split across frames', [first.map(p => p.type), rest.map(p => p.type)], [['connack'], ['publish', 'pingresp']]);
  eq('connect starts right', Array.from(M.encodeConnect({ clientId: 'x', will: { topic: 't', retain: true } }).subarray(0, 1)), [0x10]);
  // Topic patterns.
  eq('topic patterns', [M.topicMatches('games/+', 'games/abc'), M.topicMatches('games/+', 'games/a/b'),
    M.topicMatches('#', 'a/b/c'), M.topicMatches('inbox/me', 'inbox/you'), M.topicMatches('games/+', 'games')],
    [true, false, true, false, false]);
  // Each Wi-Fi's room and key come from its public address: the same address, the same room.
  const k1 = await Net.deriveKeys('203.0.113.7'), k1b = await Net.deriveKeys('203.0.113.7'), k2 = await Net.deriveKeys('198.51.100.2');
  eq('same address, same room', [k1.id === k1b.id, k1.id.length, k1.topic === 'tenthousand/v1/' + k1.id], [true, 20, true]);
  eq('another address, another room', k1.id === k2.id, false);
  // Messages are sealed: only the same Wi-Fi's key opens them, and a changed one doesn't open.
  const sealed = await Net.seal(k1.key, { hello: 'Gus', n: 3 });
  eq('sealed and opened', await Net.open(k1b.key, sealed), { hello: 'Gus', n: 3 });
  eq('another Wi-Fi can’t read it', await Net.open(k2.key, sealed), null);
  const tampered = sealed.slice(); tampered[20] ^= 1;
  eq('a changed message is refused', await Net.open(k1.key, tampered), null);

  // ---------------------------------------------------------------- sound going quiet on phones
  section = 'sound recovery';
  // On a phone, coming back to the game swaps the audio for a fresh one at the next tap (the
  // old one can be silently broken), keeping the decoded sounds, so that tap's sound is heard.
  p = soundPage({ strict: true, touch: true });
  await p.tap();
  const firstCtx = p.contexts[p.contexts.length - 1];
  await p.tap();
  eq('phone: ordinary taps don’t replace it', p.contexts.length, 1);
  p.away();
  eq('phone: nothing happens until a tap', [p.contexts.length, firstCtx.state], [1, 'running']);
  const playedBefore = p.started.length;
  p.Sound.play('roll-2');   // (the computer's roll before the tap: may be silent, never queued up)
  await p.tap();
  eq('phone: the tap after coming back makes a fresh one', [p.contexts.length, firstCtx.state, p.Sound.state()], [2, 'closed', 'running']);
  p.Sound.play('roll-2');
  eq('phone: and sounds play on it straight away', p.started.length > playedBefore, true);
  await p.tap();
  eq('phone: then taps are ordinary again', p.contexts.length, 2);
  // The system interrupting it while playing (a call, an alarm): fresh at the next tap.
  p.contexts[1].set('interrupted');
  await p.tap();
  eq('phone: after an interruption, a fresh one', [p.contexts.length, p.Sound.state()], [3, 'running']);

  // On a computer the audio doesn't go quiet that way: coming back only wakes it.
  p = soundPage({ strict: true, touch: false });
  await p.tap();
  p.away();
  await p.tap();
  eq('computer: coming back keeps the same one', [p.contexts.length, p.Sound.state()], [1, 'running']);

  console.log((failed ? failed + ' failed, ' : '') + passed + ' passed');
  process.exitCode = failed ? 1 : 0;
})();

// (The result is printed at the end of the sound start-up tests above, which wait on promises.)
