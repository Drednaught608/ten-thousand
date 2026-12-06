/*
 * Ten Thousand: scoring rules.
 * Classic script (no modules): attaches to window.TenK.Scoring.
 *
 * Official Ten Thousand scoring:
 *   single 1 = 100, single 5 = 50
 *   three 1s = 1,000
 *   three of a kind = face x 100
 *   four of a kind = three-of-a-kind value + 50
 *   five of a kind = three-of-a-kind value + 50 + 50
 *   six of a kind = 10,000
 *   straight 1-6 = 2,000
 * Four and five 1s are not special: three 1s score 1,000 and each extra 1
 * is a plain single 1 (100). There is no three-pairs combination (that's
 * Farkle, not Ten Thousand). Combinations only count within a single roll.
 */
(function (TenK) {
  'use strict';

  var STRAIGHT = 2000;
  var SIX_OF_A_KIND = 10000;

  function countFaces(dice) {
    var c = [0, 0, 0, 0, 0, 0, 0];
    for (var i = 0; i < dice.length; i++) c[dice[i]]++;
    return c;
  }

  function kindScore(face, n) {
    if (n >= 6) return SIX_OF_A_KIND;
    var base = face === 1 ? 1000 : face * 100;
    return base + 50 * (n - 3);
  }

  // Best score that uses EVERY die described by counts `c`, or -1 if some die can't score.
  function bestUsingAll(c, total) {
    if (total === 0) return 0;
    var best = -1, f, n, r;

    if (total === 6 && c[1] === 1 && c[2] === 1 && c[3] === 1 && c[4] === 1 && c[5] === 1 && c[6] === 1) {
      best = STRAIGHT;
    }

    // The lowest remaining face must be used by some combination.
    f = 1;
    while (c[f] === 0) f++;

    for (n = 3; n <= c[f]; n++) {
      if (f === 1 && (n === 4 || n === 5)) continue;   // extra 1s count as singles instead
      c[f] -= n;
      r = bestUsingAll(c, total - n);
      c[f] += n;
      if (r >= 0) best = Math.max(best, r + kindScore(f, n));
    }
    if (f === 1 || f === 5) {
      c[f] -= 1;
      r = bestUsingAll(c, total - 1);
      c[f] += 1;
      if (r >= 0) best = Math.max(best, r + (f === 1 ? 100 : 50));
    }
    return best;
  }

  /** Score of a set of dice where every die must count. 0 for empty, -1 if invalid. */
  function score(dice) {
    if (!dice || !dice.length) return 0;
    return bestUsingAll(countFaces(dice), dice.length);
  }

  /** Every non-empty subset of `dice` that is a valid scoring selection. */
  function options(dice) {
    var out = [], n = dice.length;
    for (var mask = 1; mask < (1 << n); mask++) {
      var idx = [], vals = [];
      for (var i = 0; i < n; i++) {
        if (mask & (1 << i)) { idx.push(i); vals.push(dice[i]); }
      }
      var s = score(vals);
      if (s > 0) out.push({ indices: idx, score: s });
    }
    return out;
  }

  /** Highest-scoring valid selection, or null when the roll is a bust. */
  function best(dice) {
    var b = null;
    options(dice).forEach(function (o) {
      if (!b || o.score > b.score) b = o;
    });
    return b;
  }

  function hasScore(dice) {
    return best(dice) !== null;
  }

  /** For each die: can it be part of any valid scoring selection? */
  function scoringMask(dice) {
    var mask = dice.map(function () { return false; });
    options(dice).forEach(function (o) {
      o.indices.forEach(function (i) { mask[i] = true; });
    });
    return mask;
  }

  TenK.Scoring = {
    score: score,
    options: options,
    best: best,
    hasScore: hasScore,
    scoringMask: scoringMask,
    kindScore: kindScore,
    STRAIGHT: STRAIGHT,
    SIX_OF_A_KIND: SIX_OF_A_KIND
  };
})(window.TenK = window.TenK || {});
