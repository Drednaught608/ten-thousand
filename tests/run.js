#!/usr/bin/env node
/*
 * Ten Thousand: tests. No npm or packages needed, just Node.js:
 *
 *     node tests/run.js
 *
 * Loads the game's classic scripts into a stand-in `window`, the same way the
 * page does, and checks the scoring rules, turn logic, dice selection, save
 * repair and dev-mode storage. It also plays 300 computer-only games, saving
 * and reloading the state at every step. Exits with code 1 if anything fails.
 */
'use strict';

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
      // Save and reload at every step, as closing the tab would.
      const fixes = G.repair(JSON.parse(JSON.stringify(st)));
      if (fixes.length) { eq('a reload changes nothing (game ' + g + ')', fixes, []); ok = false; break; }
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
  St.setItem('tenthousand.sound.v1', 'off');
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

// ---------------------------------------------------------------- result

console.log((failed ? failed + ' failed, ' : '') + passed + ' passed');
process.exitCode = failed ? 1 : 0;
