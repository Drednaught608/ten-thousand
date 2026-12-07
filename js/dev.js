/*
 * Ten Thousand: dev menu, for testing.
 *
 * Only switched on when the page is opened with ?dev in the address, for example
 * index.html?dev or https://you.github.io/ten-thousand/?dev. It adds a Dev button
 * to the header that lets you:
 *   - choose the faces of the next roll (or of every roll), with presets for six of
 *     a kind (Ten Thousand), a straight, three 1s, four or five of a kind, all
 *     pointers, a bust and so on
 *   - play each sound effect
 *   - reset the dev session: wipe this tab's dev game, records, settings and
 *     chosen faces, then reload as if the tab were new
 * Dev mode never reads or writes localStorage (see js/storage.js). Its game,
 * records, settings and the chosen faces live in this tab's sessionStorage, so
 * they survive a reload but not closing the tab.
 */
(function (TenK) {
  'use strict';

  var enabled = !!(TenK.Storage && TenK.Storage.devMode);   // ?dev in the address; storage.js keeps dev mode out of localStorage

  var PRESETS = [
    { label: 'Ten Thousand (six 4s)', faces: [4, 4, 4, 4, 4, 4] },
    { label: 'Ten Thousand (six 1s)', faces: [1, 1, 1, 1, 1, 1] },
    { label: 'Straight', faces: [3, 6, 1, 5, 2, 4] },
    { label: 'Three 1s', faces: [1, 1, 1, 2, 3, 4] },
    { label: 'Three of a kind', faces: [3, 3, 3, 2, 4, 6] },
    { label: 'Four of a kind', faces: [6, 6, 6, 6, 2, 3] },
    { label: 'Five of a kind', faces: [2, 2, 2, 2, 2, 3] },
    { label: 'Three 1s, all pointers', faces: [1, 1, 1, 5, 5, 5] },
    { label: 'All pointers', faces: [2, 2, 2, 4, 4, 4] },
    { label: 'Bust', faces: [2, 3, 4, 6, 2, 3] }
  ];
  var SOUNDS = ['roll-1', 'roll-2', 'roll-3', 'roll-4', 'roll-5', 'roll-6', 'pass', 'bust',
                'pointers', 'three-kind', 'three-ones', 'straight', 'six-kind', 'game-over'];

  var faces = [0, 0, 0, 0, 0, 0];   // 0 = random
  var every = false;                // keep using these faces for every roll
  var KEY = 'tenthousand.dev.v1';

  // The chosen faces are kept with the dev game (in sessionStorage), so a reload keeps them.
  function load() {
    try {
      var saved = JSON.parse(TenK.Storage.getItem(KEY) || 'null');
      if (saved && Array.isArray(saved.faces) && saved.faces.length === 6) {
        faces = saved.faces.map(function (f) { return f >= 1 && f <= 6 ? Math.floor(f) : 0; });
        every = !!saved.every;
      }
    } catch (e) { /* start clear */ }
  }
  function save() {
    if (TenK.Storage.setItem) TenK.Storage.setItem(KEY, JSON.stringify({ faces: faces, every: every }));
  }

  function $(id) { return document.getElementById(id); }
  function armed() { return faces.some(function (f) { return f > 0; }); }

  /**
   * Called by the game right before a roll of `n` dice. Returns the chosen faces
   * (null entries are random) or null to roll normally.
   */
  function takeRoll(n) {
    if (!enabled || !armed()) return null;
    var out = faces.slice(0, n).map(function (f) { return f || null; });
    if (!every) faces = [0, 0, 0, 0, 0, 0];
    save();
    renderPill();
    if ($('dlg-dev').open) renderFaces();
    return out;
  }

  function nextCount() { return TenK.App ? TenK.App.nextRollCount() : 6; }

  // ---------------------------------------------------------------- UI

  function renderFaces() {
    var box = $('dev-faces'), n = nextCount();
    box.innerHTML = '';
    faces.forEach(function (f, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'dev-face' + (i >= n ? ' unused' : '');
      b.title = 'Die ' + (i + 1) + ': ' + (f ? f : 'random') + '. Click to change.';
      b.setAttribute('aria-label', b.title);
      if (f) b.appendChild(TenK.Dice.mini(f));
      else { var q = document.createElement('span'); q.className = 'dev-random'; q.textContent = '?'; b.appendChild(q); }
      b.addEventListener('click', function () {
        faces[i] = (faces[i] + 1) % 7;    // random, 1, 2 ... 6, random
        save();
        renderFaces();
        renderPill();
      });
      box.appendChild(b);
    });
    $('dev-count').textContent = 'The next roll uses ' + n + (n === 1 ? ' die' : ' dice') +
      (n < 6 ? ', so only the first ' + n + ' count.' : '.');
    $('dev-every').checked = every;
  }

  function renderPill() {
    var pill = $('dev-pill');
    if (!enabled || !armed()) { pill.hidden = true; return; }
    pill.hidden = false;
    pill.textContent = (every ? 'Every roll: ' : 'Next roll: ') +
      faces.map(function (f) { return f || '?'; }).join(' ');
  }

  function open() {
    if (TenK.App) TenK.App.closeDialogs();
    renderFaces();
    if (TenK.App) TenK.App.showDialog($('dlg-dev'));
    else $('dlg-dev').showModal();
  }

  function init() {
    if (!enabled) return;
    load();
    $('btn-dev').hidden = false;
    $('btn-dev').addEventListener('click', open);
    $('dev-pill').addEventListener('click', open);

    var presets = $('dev-presets');
    PRESETS.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn small ghost';
      b.textContent = p.label;
      b.addEventListener('click', function () { faces = p.faces.slice(); save(); renderFaces(); renderPill(); });
      presets.appendChild(b);
    });

    var sounds = $('dev-sounds');
    SOUNDS.forEach(function (name) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn small ghost';
      b.textContent = name;
      b.addEventListener('click', function () { TenK.Sound.play(name); });
      sounds.appendChild(b);
    });

    // Start the dev session over: wipe this tab's dev data (never localStorage) and reload.
    $('dev-reset').addEventListener('click', function () {
      TenK.Storage.resetDev();
      window.location.reload();
    });

    $('dev-every').addEventListener('change', function () { every = $('dev-every').checked; save(); renderPill(); });
    $('dev-clear').addEventListener('click', function () {
      faces = [0, 0, 0, 0, 0, 0];
      every = false;
      save();
      renderFaces();
      renderPill();
    });
    renderPill();
  }

  TenK.Dev = { enabled: enabled, takeRoll: takeRoll, open: open };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window.TenK = window.TenK || {});
