/*
 * Ten Thousand: 3D CSS dice and the roll animation.
 *
 * Each die is a <button> containing a CSS cube with six pip faces.
 * Opposite faces sum to 7: front 1, back 6, right 2, left 5, top 3, bottom 4.
 * Rolling spins each cube through several whole turns and lands on the
 * orientation that shows the rolled value, while the wrapper "tosses"
 * the die onto the table.
 */
(function (TenK) {
  'use strict';

  var PIPS = {
    1: [5],
    2: [3, 7],
    3: [3, 5, 7],
    4: [1, 3, 7, 9],
    5: [1, 3, 5, 7, 9],
    6: [1, 3, 4, 6, 7, 9]
  };
  var FACES = [['front', 1], ['back', 6], ['right', 2], ['left', 5], ['top', 3], ['bottom', 4]];
  // rotateX / rotateY (degrees) that bring each value to the front.
  var ORIENT = { 1: [0, 0], 2: [0, -90], 3: [-90, 0], 4: [90, 0], 5: [0, 90], 6: [0, 180] };
  // Constant tilt so the dice read as 3D cubes at rest.
  var TILT = 'rotateX(-14deg) rotateY(12deg) ';

  function seeded(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function face(value, cls) {
    var f = document.createElement('div');
    f.className = cls + ' v' + value;
    PIPS[value].forEach(function (p) {
      var s = document.createElement('span');
      s.className = 'pip p' + p;
      f.appendChild(s);
    });
    return f;
  }

  function orientation(value, spins) {
    var o = ORIENT[value];
    spins = spins || [0, 0, 0];
    return TILT +
      'rotateX(' + (o[0] + spins[0] * 360) + 'deg) ' +
      'rotateY(' + (o[1] + spins[1] * 360) + 'deg) ' +
      'rotateZ(' + (spins[2] * 360) + 'deg)';
  }

  /** Build a die button showing `value`. `seed` keeps its resting scatter stable across re-renders. */
  function create(value, index, seed) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'die';
    btn.dataset.index = index;
    btn.setAttribute('aria-label', 'Die ' + (index + 1) + ' showing ' + value);
    btn.setAttribute('aria-pressed', 'false');

    var r = seeded((seed || 1) * 7919 + index * 104729 + 17);
    btn.style.setProperty('--jx', ((r() * 2 - 1) * 10).toFixed(1) + 'px');
    btn.style.setProperty('--jy', ((r() * 2 - 1) * 10).toFixed(1) + 'px');
    btn.style.setProperty('--rz', ((r() * 2 - 1) * 16).toFixed(1) + 'deg');

    var shadow = document.createElement('div');
    shadow.className = 'die-shadow';
    var cube = document.createElement('div');
    cube.className = 'cube';
    // A slightly smaller, less rounded solid cube just inside the faces. The faces' rounded
    // corners leave a small hole where three of them meet; this fills it, so the die reads
    // as one solid piece instead of six cards with gaps at the corners.
    FACES.forEach(function (f) {
      var core = document.createElement('div');
      core.className = 'core core-' + f[0];
      cube.appendChild(core);
    });
    FACES.forEach(function (f) { cube.appendChild(face(f[1], 'face face-' + f[0])); });
    cube.style.transform = orientation(value);
    // The cube sits in a holder that carries it toward you as it's thrown (css: toss-depth), so
    // the cube's own transform is free for its spin.
    var lift = document.createElement('div');
    lift.className = 'lift';
    lift.appendChild(cube);

    btn.appendChild(shadow);
    btn.appendChild(lift);
    return btn;
  }

  /** Small flat die used in the "set aside" tray. */
  function mini(value) {
    var d = face(value, 'mini-die');
    d.setAttribute('role', 'img');
    d.setAttribute('aria-label', String(value));
    return d;
  }

  function reducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function rnd(n) { return Math.floor(Math.random() * n); }
  function sign() { return Math.random() < 0.5 ? -1 : 1; }

  /** Animate freshly created die elements onto their values. Returns total duration in ms. */
  function roll(els, values) {
    var reduce = reducedMotion();
    var plans = [];
    var total = 0;

    els.forEach(function (el, i) {
      var cube = el.querySelector('.cube');
      var delay = reduce ? 0 : i * 60 + rnd(90);
      var dur = reduce ? 220 : 950 + rnd(400);
      cube.style.transition = 'none';
      cube.style.transform = TILT + 'rotateX(' + rnd(360) + 'deg) rotateY(' + rnd(360) + 'deg) rotateZ(' + rnd(360) + 'deg)';
      if (!reduce) {
        el.style.setProperty('--fx', ((Math.random() * 2 - 1) * 240).toFixed(0) + 'px');
        el.style.setProperty('--fy', (-(150 + rnd(140))) + 'px');
        el.style.setProperty('--dur', Math.round(dur * 0.85) + 'ms');
        el.style.setProperty('--delay', delay + 'ms');
        el.classList.add('tossing');
      }
      plans.push({ cube: cube, value: values[i], dur: dur, delay: delay });
      total = Math.max(total, delay + dur);
    });

    // Force a style flush so the start orientation is applied before the transition.
    void document.body.offsetHeight;

    plans.forEach(function (p) {
      var spins = reduce ? [1, 0, 0] : [sign() * (2 + rnd(3)), sign() * (1 + rnd(3)), sign() * rnd(2)];
      p.cube.style.transition = 'transform ' + p.dur + 'ms cubic-bezier(.15,.65,.3,1) ' + p.delay + 'ms';
      p.cube.style.transform = orientation(p.value, spins);
    });

    window.setTimeout(function () {
      els.forEach(function (el) { el.classList.remove('tossing'); });
    }, total + 40);

    return total + 60;
  }

  TenK.Dice = { create: create, mini: mini, roll: roll };
})(window.TenK = window.TenK || {});
