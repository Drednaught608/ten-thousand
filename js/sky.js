/*
 * Ten Thousand: the Starlight theme's twinkling starfield.
 *
 * Every star is drawn on a canvas behind the page (the #sky layer in index.html) and twinkles
 * the way real stars do: the air bends their steady light, so each one's brightness wanders in
 * small, quick, irregular steps, and its colour drifts faintly toward blue or warm white.
 * Brighter stars shimmer more; faint ones barely move. Each star's wander is a mix of three
 * waves at its own random speeds, so no two move together and none repeats in a way you'd see.
 *
 * Now and then a shooting star streaks across: from a random place, in a random direction, at
 * its own speed and with its own streak length, fading in and out within about a second. The
 * next one comes 6 to 18 seconds later, so they never fall into a rhythm.
 *
 * The moon shows today's real phase, worked out from the device's date: no internet needed (see
 * moonAge below).
 *
 * It only runs in the Starlight theme (it watches <html data-theme>), pauses while the page is
 * hidden, and draws about 30 times a second (every frame while a shooting star is crossing, so
 * it moves smoothly). With reduced motion turned on it draws the stars once and keeps them
 * still, with no shooting stars. The nebulae and the aurora are plain CSS (css/style.css).
 */
(function (TenK) {
  'use strict';

  var FPS = 30;
  var AREA_PER_STAR = 1250;   // one star per this many square pixels of screen

  var root = document.documentElement;
  var reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  var sky, canvas, ctx;
  var stars = [];
  var width = 0, height = 0, dpr = 1;
  var raf = null, lastDraw = 0;
  var sprites = {};
  var meteors = [];            // shooting stars crossing right now
  var nextMeteor = 0;          // when the next one starts (performance.now() time)
  var METEOR_GAP = [6000, 18000];   // ms between shooting stars

  // Star colours as r,g,b: most are white, a few faintly tinted. COOL and WARM are the colours a
  // star's light drifts toward as it twinkles.
  var TINTS = ['255,255,255', '255,255,255', '255,255,255', '255,255,255', '255,255,255', '255,255,255',
               '190,240,255', '255,214,246', '255,243,196'];
  var COOL = '200,222,255', WARM = '255,228,206';

  function on() { return root.getAttribute('data-theme') === 'starlight'; }

  /** A soft round glow in one colour, drawn once and stamped for every star of that colour. */
  function sprite(rgb) {
    if (sprites[rgb]) return sprites[rgb];
    var c = document.createElement('canvas');
    c.width = c.height = 32;
    var g = c.getContext('2d');
    var grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(' + rgb + ',1)');
    grad.addColorStop(.28, 'rgba(' + rgb + ',1)');     // a crisp core
    grad.addColorStop(.45, 'rgba(' + rgb + ',.35)');   // and a little glow
    grad.addColorStop(1, 'rgba(' + rgb + ',0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 32, 32);
    sprites[rgb] = c;
    return c;
  }

  function rand(a, b) { return a + Math.random() * (b - a); }

  function makeStars() {
    var count = Math.round(width * height / AREA_PER_STAR);
    stars = [];
    for (var i = 0; i < count; i++) {
      // Mostly tiny stars, some medium, a few bright ones.
      var roll = Math.random();
      var r = roll < .74 ? rand(.35, .75) : roll < .95 ? rand(.75, 1.25) : rand(1.25, 1.9);
      var bright = Math.min(1, (r - .35) / 1.4);          // 0 faint .. 1 bright
      stars.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: r,
        tint: TINTS[Math.floor(Math.random() * TINTS.length)],
        base: .5 + bright * .45,                           // usual brightness
        amp: .18 + bright * .32,                           // how far it wanders (a share of base)
        hue: .15 + bright * .5,                            // how strongly its colour drifts
        // Three waves at the star's own speeds (radians per second) and starting points.
        f1: rand(3, 7), f2: rand(8, 15), f3: rand(17, 29),
        p1: rand(0, 6.3), p2: rand(0, 6.3), p3: rand(0, 6.3),
        cf: rand(.6, 1.6), cp: rand(0, 6.3)
      });
    }
  }

  /** A new shooting star: somewhere on screen, heading any way, with its own speed and streak. */
  function launchMeteor(now) {
    var angle = Math.random() * Math.PI * 2;
    var speed = rand(380, 950);                         // px per second
    var life = rand(.55, 1.25);                         // seconds, fading in and out
    meteors.push({
      x: rand(.05, .95) * width, y: rand(.05, .95) * height,
      dx: Math.cos(angle), dy: Math.sin(angle),
      speed: speed, life: life,
      len: rand(60, 260),                               // longest the streak gets, in px
      w: rand(1, 2.2),                                  // thickness at the head
      born: now
    });
  }

  function drawMeteors(now) {
    for (var i = meteors.length - 1; i >= 0; i--) {
      var m = meteors[i];
      var age = (now - m.born) / 1000;
      var p = age / m.life;
      if (p >= 1) { meteors.splice(i, 1); continue; }
      var travelled = m.speed * age;
      var hx = m.x + m.dx * travelled, hy = m.y + m.dy * travelled;
      var tail = Math.min(m.len, travelled);           // the streak grows from where it started
      var tx = hx - m.dx * tail, ty = hy - m.dy * tail;
      // Fades in quickly, holds, then fades out over the last part of its life.
      var a = p < .15 ? p / .15 : p > .55 ? (1 - p) / .45 : 1;
      var grad = ctx.createLinearGradient(tx, ty, hx, hy);
      grad.addColorStop(0, 'rgba(191,243,255,0)');
      grad.addColorStop(.7, 'rgba(191,243,255,' + (.45 * a).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(255,255,255,' + a.toFixed(3) + ')');
      ctx.globalAlpha = 1;
      ctx.strokeStyle = grad;
      ctx.lineWidth = m.w;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      // A small glow at the head.
      var g = m.w * 5;
      ctx.globalAlpha = a;
      ctx.drawImage(sprite('210,246,255'), hx - g / 2, hy - g / 2, g, g);
    }
    ctx.globalAlpha = 1;
  }

  function resize() {
    if (!canvas) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    makeStars();
    draw(performance.now());
  }

  function draw(now) {
    var t = now / 1000;
    var still = reduce.matches;
    ctx.clearRect(0, 0, width, height);
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      var n = still ? 0 : Math.sin(s.f1 * t + s.p1) * .5 + Math.sin(s.f2 * t + s.p2) * .3 + Math.sin(s.f3 * t + s.p3) * .2;
      var a = s.base * (1 + s.amp * n);
      if (a <= 0) continue;
      if (a > 1) a = 1;
      var size = s.r * 5;
      var x = s.x - size / 2, y = s.y - size / 2;
      // The colour drift: part of the light drawn in cool or warm instead of the star's own tint.
      var c = still ? 0 : Math.sin(s.cf * t + s.cp) * s.hue;
      var shift = Math.abs(c);
      ctx.globalAlpha = a * (1 - shift);
      ctx.drawImage(sprite(s.tint), x, y, size, size);
      if (shift > .02) {
        ctx.globalAlpha = a * shift;
        ctx.drawImage(sprite(c > 0 ? COOL : WARM), x, y, size, size);
      }
    }
    ctx.globalAlpha = 1;
    if (still) meteors = [];
    else {
      if (!nextMeteor) nextMeteor = now + rand(3000, 9000);
      if (now >= nextMeteor) {
        launchMeteor(now);
        nextMeteor = now + rand(METEOR_GAP[0], METEOR_GAP[1]);
      }
      drawMeteors(now);
    }
    // The moon hides whatever is behind it: wipe the stars (and any shooting star) out of its
    // disc, so its dark side shows the sky itself, nebula glow and all.
    if (moonSpot) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath(); ctx.arc(moonSpot.x, moonSpot.y, MOON_R + .5, 0, TAU); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  function frame(now) {
    raf = null;
    if (!on() || document.hidden) return;
    if (meteors.length || now - lastDraw >= 1000 / FPS - 2) {
      lastDraw = now;
      draw(now);
    }
    if (!reduce.matches) raf = requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------- the moon

  var SYNODIC = 29.530588853;                          // days from one new moon to the next (mean)
  var KNOWN_NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);   // a new moon: 6 January 2000, 18:14 UTC
  var moonCanvas = null, moonDrawnFor = -1;
  var TAU = Math.PI * 2;
  var MOON_R = 20;             // the disc's radius in CSS px (in a 64px canvas)
  var moonSpot = null;         // the disc's centre on screen, where js cuts it out of the stars

  /** Note where the moon's disc is on screen (after it moves), and redraw the stars around it. */
  function noteMoonSpot() {
    if (!moonCanvas) return;
    var r = moonCanvas.getBoundingClientRect();
    moonSpot = r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
    if (canvas && moonSpot) draw(performance.now());
  }

  /**
   * The moon's age in days (0 = new, about 14.8 = full) on a date, from the mean length of the
   * lunar month counted from a known new moon. Real new moons wander up to about half a day from
   * this average, which doesn't show in a drawing this size.
   */
  function moonAge(date) {
    var days = ((date || new Date()).getTime() - KNOWN_NEW_MOON) / 86400000;
    var age = days % SYNODIC;
    return age < 0 ? age + SYNODIC : age;
  }

  function moonPhaseName(age) {
    var names = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous',
                 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
    return names[Math.floor(age / SYNODIC * 8 + .5) % 8];
  }

  /**
   * The Moon's face: img/moon.jpg, NASA's Lunar Reconnaissance Orbiter mosaic of the near side
   * (public domain; NASA/GSFC/Arizona State University), lit evenly so the phase can be drawn
   * over it. Until it has loaded (or if it can't), the moon is drawn plain.
   */
  var moonFace = new Image(), moonFaceReady = false, moonShownFor;
  moonFace.onload = function () { moonFaceReady = true; if (moonCanvas) drawMoon(moonShownFor); };
  moonFace.src = 'img/moon.jpg';

  /**
   * Draw the moon as it looks tonight (from the northern hemisphere): the lit part on the right
   * while it waxes and on the left while it wanes, with the shadow's edge (the terminator) an
   * ellipse whose width follows the phase. The dark part is solid (it hides the stars behind
   * it) and glows faintly with earthshine, as the real one does: sunlight bounced off the Earth,
   * which from the Moon looks nearly full when the Moon is a thin crescent. So it's brightest
   * then, fades as the Moon fills out (the Earth wanes, and the lit part's glare drowns it), and
   * is gone by full moon. (At new moon itself the real Moon is lost in the Sun's glare; here it
   * keeps its earthshine so it's still there in the night sky.)
   */
  function drawMoon(date) {
    if (!moonCanvas) return;
    moonShownFor = date;
    var age = moonAge(date), f = age / SYNODIC;       // 0 new, .5 full
    var css = 64, scale = Math.min(window.devicePixelRatio || 1, 2), size = Math.round(css * scale);
    moonCanvas.width = moonCanvas.height = size;
    var c = moonCanvas.getContext('2d');
    c.setTransform(scale, 0, 0, scale, 0, 0);
    var cx = css / 2, cy = css / 2, R = MOON_R;
    function face(ctx, alpha) {                        // the photo, filling the disc
      ctx.globalAlpha = alpha;
      ctx.drawImage(moonFace, cx - R, cy - R, 2 * R, 2 * R);
      ctx.globalAlpha = 1;
    }
    function disc(ctx) { ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); }

    // The dark side: the stars behind it are wiped out (see draw), so it's the sky itself,
    // lifted by earthshine to an ashen glow with the seas only just hinted, as it looks to the
    // naked eye (binoculars show them clearly).
    var lit = (1 - Math.cos(2 * Math.PI * f)) / 2;    // the fraction of the face that's sunlit
    var earthshine = .12 * (1 - lit) * (1 - lit);      // how full the Earth looks from the Moon, less the glare
    c.save();
    disc(c);
    c.clip();
    if (moonFaceReady) face(c, earthshine * .55);
    c.fillStyle = 'rgba(150, 165, 235, ' + (earthshine * (moonFaceReady ? .7 : 1)).toFixed(3) + ')';
    c.fill();                                          // earthshine is bluish: it's light off the Earth
    c.restore();

    // The lit part: the bright limb on one side, the terminator ellipse on the other. Drawn on
    // its own canvas (softened a touch at the terminator, where the light grazes the surface),
    // filled with the face, then laid on with its glow.
    var k = Math.cos(2 * Math.PI * f);                 // 1 at new, 0 at the quarters, -1 at full
    var off = document.createElement('canvas');
    off.width = off.height = size;
    var o = off.getContext('2d');
    o.setTransform(scale, 0, 0, scale, 0, 0);
    o.save();
    o.translate(cx, cy);
    if (f > .5) o.scale(-1, 1);                        // waning: lit on the left instead
    o.beginPath();
    o.arc(0, 0, R, -Math.PI / 2, Math.PI / 2, false);  // the lit limb, top to bottom down the right
    if (Math.abs(k) > .001) o.ellipse(0, 0, Math.abs(k) * R, R, 0, Math.PI / 2, -Math.PI / 2, k > 0);
    else o.lineTo(0, -R);
    o.closePath();
    o.restore();                                       // (the path keeps its shape; the photo isn't flipped)
    o.filter = 'blur(.6px)';
    o.fillStyle = '#fff';
    o.fill();
    o.filter = 'none';
    o.globalCompositeOperation = 'source-in';
    if (moonFaceReady) {
      face(o, 1);
      o.globalCompositeOperation = 'source-atop';      // moonlight is a touch warm
      o.fillStyle = 'rgba(255, 236, 200, .08)'; o.fillRect(0, 0, css, css);
    } else {
      var g = o.createRadialGradient(cx - R * .3, cy - R * .35, R * .1, cx, cy, R);
      g.addColorStop(0, '#fbf8ee'); g.addColorStop(1, '#d8d9ea');
      o.fillStyle = g; o.fillRect(0, 0, css, css);
    }
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.shadowColor = 'rgba(200, 212, 255, .7)';
    c.shadowBlur = 14 * scale;
    c.drawImage(off, 0, 0);
    c.restore();
    moonCanvas.title = moonPhaseName(age);
    moonDrawnFor = Math.floor(Date.now() / 3600000);   // redrawn when the hour changes
  }

  /**
   * Hang the moon by the scoreboard: in the margin beside it when the window is wide enough
   * for that, otherwise just below it. It follows the scoreboard as it grows (more players,
   * Scoring opened). On a phone the game fills the screen, so the moon sits behind the right
   * end of the Set Aside box, which is clear glass there (and usually empty), and follows it
   * as the page scrolls.
   */
  var MOON_SIZE = 64, MOON_GAP = 28;
  function placeMoon() {
    if (!moonCanvas) return;
    var board = document.querySelector('.scores-panel'), kept = document.querySelector('.kept');
    var st = moonCanvas.style;
    var high = false;   // up beside the scoreboard: the left aurora then moves down, out of its way (css)
    var x, y, r;
    if (window.innerWidth < 761) {
      moonCanvas.parentNode.classList.remove('moon-high');
      if (!kept) { st.left = st.top = st.bottom = ''; noteMoonSpot(); return; }
      r = kept.getBoundingClientRect();                 // the sky is fixed, so this is where it is on screen
      st.left = Math.round(r.right - MOON_R - 16 - MOON_SIZE / 2) + 'px';
      st.top = Math.round(r.top + r.height / 2 - MOON_SIZE / 2) + 'px';
      st.bottom = 'auto';
      noteMoonSpot();
      return;
    }
    if (!board) { st.left = st.top = st.bottom = ''; noteMoonSpot(); return; }
    r = board.getBoundingClientRect();
    var y0 = window.scrollY || 0;
    if (r.left >= MOON_SIZE + 2 * MOON_GAP) {          // room beside it: in the margin, close by
      high = true;
      x = Math.max(MOON_GAP / 2, r.left - MOON_SIZE - 2 * MOON_GAP);
      y = r.top + y0 + 24;
    } else {                                            // below it, a little left of centre
      x = r.left + r.width * .3 - MOON_SIZE / 2;
      y = r.bottom + y0 + MOON_GAP;
    }
    y = Math.min(y, window.innerHeight - MOON_SIZE - 16);   // never off the bottom of the sky
    st.left = Math.round(x) + 'px';
    st.top = Math.round(y) + 'px';
    st.bottom = 'auto';
    moonCanvas.parentNode.classList.toggle('moon-high', high);
    noteMoonSpot();
  }

  function start() {
    if (!on()) { stop(); return; }
    if (!moonCanvas) {
      var skyEl = document.getElementById('sky');
      if (skyEl) {
        moonCanvas = document.createElement('canvas');
        moonCanvas.className = 'sky-moon';
        skyEl.appendChild(moonCanvas);
        var board = document.querySelector('.scores-panel');
        if (board && window.ResizeObserver) new ResizeObserver(placeMoon).observe(board);
      }
    }
    if (Math.floor(Date.now() / 3600000) !== moonDrawnFor) drawMoon();
    placeMoon();
    if (!canvas) {
      sky = document.getElementById('sky');
      if (!sky) return;
      canvas = document.createElement('canvas');
      canvas.className = 'sky-stars';
      sky.insertBefore(canvas, sky.firstChild);
      ctx = canvas.getContext('2d');
      resize();
    }
    if (!raf && !document.hidden) raf = requestAnimationFrame(frame);
  }

  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    meteors = [];        // no half-finished streak when it comes back
    nextMeteor = 0;
  }

  var resizeTimer = null, scrollPending = false;
  window.addEventListener('scroll', function () {        // on a phone the moon rides with the Set Aside box
    if (scrollPending || !moonCanvas || window.innerWidth >= 761 || !on()) return;
    scrollPending = true;
    requestAnimationFrame(function () { scrollPending = false; placeMoon(); });
  }, { passive: true });
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { if (canvas) resize(); placeMoon(); }, 150);
  });
  document.addEventListener('visibilitychange', function () { if (document.hidden) stop(); else start(); });
  if (reduce.addEventListener) reduce.addEventListener('change', function () { if (canvas) draw(performance.now()); start(); });
  if (window.MutationObserver) new MutationObserver(start).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

  TenK.Sky = {
    start: start, stop: stop,
    count: function () { return stars.length; },
    /** The moon's age in days (0 new, about 14.8 full) and the name of its phase, for a date. */
    moon: function (date) { var a = moonAge(date); return { age: a, phase: moonPhaseName(a) }; },
    /** For testing: draw the moon as it looks on another date (the next hour change redraws today's). */
    showMoon: function (date) { drawMoon(date); },
    /** For testing: launch a shooting star now. */
    meteor: function () { if (canvas) launchMeteor(performance.now()); return meteors.length; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})(window.TenK = window.TenK || {});
