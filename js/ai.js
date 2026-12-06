/*
 * Ten Thousand: a simple computer opponent.
 * decide(state) is deterministic for a given state, so the UI can show the
 * CPU's selection first and then act on it after a short pause.
 */
(function (TenK) {
  'use strict';

  var S = TenK.Scoring, G = TenK.Game;

  // Rough value of having N dice left to roll (used to prefer keeping fewer dice).
  var POTENTIAL = { 1: 30, 2: 60, 3: 110, 4: 180, 5: 280, 6: 420 };
  // Bank once the turn total reaches this, by number of dice that would be left.
  var BANK_AT = { 1: 250, 2: 300, 3: 400, 4: 750, 5: 1500, 6: Infinity };

  function leaderScore(st) {
    var best = 0;
    st.players.forEach(function (q, i) {
      if (i !== st.current && q.score > best) best = q.score;
    });
    return best;
  }

  function shouldBank(st, p, total, left) {
    if (!p.onBoard && total < st.entry) return false;
    var leader = leaderScore(st);
    if (st.finalRound) return p.score + total > leader;   // must beat the leader, nothing else matters
    if (p.score + total >= st.target) return true;
    if (left === 6) return false;                          // hot dice: always keep going
    var threshold = BANK_AT[left];
    if (leader - p.score > 3000) threshold *= 1.5;         // far behind: take more risk
    return total >= threshold;
  }

  function decide(st) {
    var t = st.turn, p = G.current(st);
    if (t.phase !== 'rolled') return { action: 'roll', selected: [] };

    var opts = S.options(t.dice);
    if (!opts.length) return { action: 'roll', selected: [] };
    var n = t.dice.length;
    var leftAfter = function (o) { var l = n - o.indices.length; return l === 0 ? 6 : l; };

    var best = opts[0];
    opts.forEach(function (o) { if (o.score > best.score) best = o; });
    if (shouldBank(st, p, t.points + best.score, leftAfter(best))) {
      return { action: 'bank', selected: best.indices.slice() };
    }

    var pick = null, pickValue = -Infinity;
    opts.forEach(function (o) {
      var l = n - o.indices.length;
      var v = o.score + (l === 0 ? POTENTIAL[6] + 100 : POTENTIAL[l]);
      if (v > pickValue || (v === pickValue && o.score > pick.score)) { pick = o; pickValue = v; }
    });
    return { action: 'roll', selected: pick.indices.slice() };
  }

  TenK.AI = { decide: decide };
})(window.TenK = window.TenK || {});
