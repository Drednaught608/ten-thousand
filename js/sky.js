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
 * moonAge below). Its glare grows as it fills out, washing out the stars around it, as a bright
 * moon does in a real sky (see glareStars).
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
    stars = [];
    scatter(0, 0, width, height);
    glareStars();
  }

  /** Scatter stars over a part of the sky (x0, y0 to x1, y1), as thickly as everywhere else. */
  function scatter(x0, y0, x1, y1) {
    var count = Math.round(Math.max(0, x1 - x0) * Math.max(0, y1 - y0) / AREA_PER_STAR);
    for (var i = 0; i < count; i++) {
      // Mostly tiny stars, some medium, a few bright ones.
      var roll = Math.random();
      var r = roll < .74 ? rand(.35, .75) : roll < .95 ? rand(.75, 1.25) : rand(1.25, 1.9);
      var bright = Math.min(1, (r - .35) / 1.4);          // 0 faint .. 1 bright
      stars.push({
        x: rand(x0, x1),
        y: rand(y0, y1),
        r: r,
        bright: bright,
        seen: 1,                                           // how much of it the moon's glare leaves (see glareStars)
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
    // The sky's own size, not the window's: the window counts the scrollbar, and a canvas drawn
    // wider than it's shown is squeezed to fit, which would slide the stars out from under
    // where the moon's disc is cut out of them.
    var box = sky.getBoundingClientRect();
    var w = Math.round(box.width) || window.innerWidth, h = Math.round(box.height) || window.innerHeight;
    // A small change (a scrollbar coming or going, a phone's toolbar sliding away) keeps the same
    // stars, so the sky doesn't jump, and scatters new ones over any part that's newly showing,
    // so no strip is left bare. A real resize scatters a new set to fill it.
    var small = stars.length && Math.abs(w - width) <= 40 && Math.abs(h - height) <= 120;
    var oldW = width, oldH = height;
    width = w; height = h;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!small) makeStars();
    else {
      if (h > oldH) scatter(0, oldH, w, h);                    // taller: the strip along the bottom
      if (w > oldW) scatter(oldW, 0, w, Math.min(h, oldH));    // wider: the strip down the side
      glareStars();
    }
    draw(performance.now());
  }

  function draw(now) {
    var t = now / 1000;
    var still = reduce.matches;
    ctx.clearRect(0, 0, width, height);
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      var n = still ? 0 : Math.sin(s.f1 * t + s.p1) * .5 + Math.sin(s.f2 * t + s.p2) * .3 + Math.sin(s.f3 * t + s.p3) * .2;
      var a = s.base * (1 + s.amp * n) * s.seen;
      if (a <= .01) continue;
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
    // The moon's glare: moonlight scattered in the air, a soft haze around it that's strongest
    // close in and fades with distance (see glareStars for how far it reaches).
    if (moonSpot && moonGlare > .02) {
      var reach = glareReach(), A = .2 * moonGlare;
      var haze = ctx.createRadialGradient(moonSpot.x, moonSpot.y, MOON_R, moonSpot.x, moonSpot.y, MOON_R + reach);
      haze.addColorStop(0, 'rgba(200,212,255,' + A.toFixed(3) + ')');
      haze.addColorStop(.12, 'rgba(200,212,255,' + (A * .5).toFixed(3) + ')');
      haze.addColorStop(.35, 'rgba(200,212,255,' + (A * .18).toFixed(3) + ')');
      haze.addColorStop(.7, 'rgba(200,212,255,' + (A * .04).toFixed(3) + ')');
      haze.addColorStop(1, 'rgba(200,212,255,0)');
      ctx.fillStyle = haze;
      ctx.beginPath(); ctx.arc(moonSpot.x, moonSpot.y, MOON_R + reach, 0, TAU); ctx.fill();
    }
    // The moon hides whatever is behind it: wipe the stars (and any shooting star) out of its
    // disc, so its dark side shows the sky itself, nebula glow and all.
    if (moonSpot) {
      ctx.fillStyle = '#000';      // solid, so it wipes them out completely (not the haze's faint fill, left set above)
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
  var moonGlare = 0;           // how strong its glare is: 1 at full moon, next to nothing as a thin crescent

  /** Note where the moon's disc is on screen (after it moves), and redraw the stars around it. */
  function noteMoonSpot() {
    if (!moonCanvas) return;
    var r = moonCanvas.getBoundingClientRect();
    moonSpot = r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
    glareStars();
    if (canvas && moonSpot) draw(performance.now());
    labelMoon();
  }

  /**
   * How bright the moon is, from its phase, as a share of the full moon's. It falls much
   * faster than the lit area does: a half moon is only about a tenth as bright as a full one
   * (its shadows are long, and a full moon's dust lights up straight back at us), and a thin
   * crescent a few hundredths of that. This is the usual formula for the moon's magnitude by
   * its phase angle (the angle at the moon between the sun and us: 0 full, 180 new). The glare
   * goes as the square root of that, roughly how the eye sees it.
   */
  function moonBrightness(f) {
    var a = Math.abs(180 - 360 * f);                    // phase angle in degrees
    var dimmer = .026 * a + 4e-9 * Math.pow(a, 4);      // magnitudes fainter than full
    return Math.pow(10, -.4 * dimmer);
  }

  /** How far the glare reaches beyond the disc, in px: wide at full moon, close in otherwise. */
  function glareReach() { return 30 + 250 * moonGlare; }

  /**
   * The moon's glare washes out the stars near it: the faint ones first and the bright ones
   * last, the closer the more, and a bright moon dims the faintest stars all over the sky a
   * little too. Worked out once per star whenever the moon moves or changes phase.
   */
  function glareStars() {
    var reach = glareReach();
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i], seen = 1;
      if (moonSpot && moonGlare > .02) {
        var d = Math.max(0, Math.hypot(s.x - moonSpot.x, s.y - moonSpot.y) - MOON_R) / reach;
        var near = d >= 1 ? 0 : (1 - d) * (1 - d);
        seen = Math.max(0, 1 - moonGlare * near * (1.3 - .55 * s.bright));
        seen *= 1 - .22 * moonGlare * (1 - s.bright);
      }
      s.seen = seen;
    }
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
   * The Moon's face: img/moon.png, painted by tools/make-moon.py from NASA's Lunar Reconnaissance
   * Orbiter photo of the near side (public domain; NASA/GSFC/Arizona State University): softened
   * to just the big seas and coloured in the theme's lavender and periwinkle, so it sits with the
   * rest of Starlight instead of looking like a photograph. Lit evenly, so the phase can be drawn
   * over it. Until it has loaded (or if it can't), the moon is drawn plain.
   */
  var moonFace = new Image(), moonFaceReady = false, moonShownFor;
  moonFace.onload = function () { moonFaceReady = true; if (moonCanvas) drawMoon(moonShownFor); };
  moonFace.src = 'img/moon.png';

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
      // A soft roundness: a glow toward the upper middle and a faint periwinkle shade at the rim.
      o.globalCompositeOperation = 'source-atop';
      var shade = o.createRadialGradient(cx - R * .15, cy - R * .25, R * .1, cx, cy, R * 1.02);
      shade.addColorStop(0, 'rgba(255, 252, 245, .16)');
      shade.addColorStop(.6, 'rgba(255, 252, 245, 0)');
      shade.addColorStop(1, 'rgba(120, 130, 205, .22)');
      o.fillStyle = shade; o.fillRect(0, 0, css, css);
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
    moonGlare = Math.sqrt(moonBrightness(f));
    glareStars();
    if (canvas) draw(performance.now());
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

  // ---------------------------------------------------------------- the phase label

  /*
   * Hovering over the moon shows a small label naming its phase ("Waxing crescent", "Full moon"
   * and so on), fading in and out. On a touch screen a tap on the moon shows it, and it stays
   * until the next tap, anywhere. The sky sits behind the game, so the pointer is followed on the
   * page and checked against where the moon is.
   *
   * In dev mode (?dev) the moon can also be clicked to step through its phases, to see how each
   * one looks: new, waxing crescent, first quarter, waxing gibbous, full, waning gibbous, last
   * quarter, waning crescent, then back to tonight's. Shift-click steps back. The phase it's
   * showing is kept with the rest of dev mode's settings (this tab's sessionStorage, through
   * storage.js), so a reload keeps it; resetting dev mode clears it.
   */
  var previewStep = -1;        // dev: which of the eight phases is showing; -1 for tonight's
  var MOON_KEY = 'tenthousand.devmoon.v1';
  if (devMode()) {
    var savedStep = parseInt(TenK.Storage.getItem(MOON_KEY), 10);
    if (savedStep >= 0 && savedStep <= 7) previewStep = savedStep;
  }
  var moonLabel = null;
  var labelHover = false;      // the mouse is over the moon
  var labelPinned = false;     // tapped on a touch screen: showing until the next tap

  function devMode() { return !!(TenK.Storage && TenK.Storage.devMode); }

  function previewDate() {
    return previewStep < 0 ? undefined : new Date(KNOWN_NEW_MOON + previewStep * SYNODIC / 8 * 86400000);
  }

  function overMoon(e) {
    if (!moonSpot || !on()) return false;
    if (e.target.closest && e.target.closest('button, a, input, select, textarea, label, dialog, .die')) return false;
    return Math.hypot(e.clientX - moonSpot.x, e.clientY - moonSpot.y) <= MOON_R + 6;
  }

  function labelMoon() {
    if (!moonSpot || !moonCanvas || !(labelHover || labelPinned)) { if (moonLabel) moonLabel.classList.remove('show'); return; }
    if (!moonLabel) {
      moonLabel = document.createElement('span');   // over the game, not in the sky behind it, so nothing covers it
      moonLabel.className = 'sky-moon-label';
      moonLabel.setAttribute('aria-hidden', 'true');
      document.body.appendChild(moonLabel);
    }
    var dev = devMode(), phase = moonPhaseName(moonAge(previewDate()));
    moonLabel.textContent = dev && previewStep < 0 ? 'Tonight: ' + phase : phase;
    moonLabel.classList.toggle('dev', dev);
    moonLabel.style.left = Math.round(moonSpot.x) + 'px';
    // Under the moon; on a phone above it instead, where it's clear of the Roll and Bank buttons.
    var phone = window.innerWidth < 761;
    moonLabel.style.top = Math.round(phone ? moonSpot.y - MOON_R - 8 : moonSpot.y + MOON_R + 10) + 'px';
    moonLabel.classList.toggle('above', phone);
    var half = moonLabel.offsetWidth / 2, edge = document.documentElement.clientWidth;   // kept on screen
    moonLabel.style.left = Math.round(Math.max(half + 6, Math.min(edge - half - 6, moonSpot.x))) + 'px';
    moonLabel.classList.add('show');                    // fades in (css)
  }

  // ---------------------------------------------------------------- the easter egg

  /*
   * On a computer, clicking the moon in an ordinary game makes it twinkle: it brightens for a
   * moment, a little burst of sparkles (four-point stars and soft glints in the theme's moonlit
   * colours) drifts out from its edge, flickering as it fades, and one of three soft twinkle
   * sounds plays (sounds/twinkle-1.mp3 to -3), never the same one twice running. Only with a
   * mouse, since on a touch screen a tap shows the phase label instead, and not in dev mode, where
   * a click steps the phase. Nothing hints at it: the pointer doesn't change. With reduced motion
   * turned on, just the sound.
   */
  var SPARKLE_COLOURS = ['#ffffff', '#eef0ff', '#c7d2ff', '#a9b8ff', '#fff0c8'];
  var lastTwinkle = -1, sparkleLayer = null, liveSparkles = 0;
  var MAX_SPARKLES = 80;       // however fast it's clicked

  function twinkle() {
    lastTwinkle = lastTwinkle < 0 ? Math.floor(Math.random() * 3)
                                  : (lastTwinkle + 1 + Math.floor(Math.random() * 2)) % 3;   // one of the other two
    if (TenK.Sound) TenK.Sound.play('twinkle-' + (lastTwinkle + 1));
    if (reduce.matches || !moonSpot || !document.body.animate) return;
    if (!sparkleLayer) {
      sparkleLayer = document.createElement('div');   // over the game, like the label
      sparkleLayer.className = 'moon-sparkles';
      sparkleLayer.setAttribute('aria-hidden', 'true');
      document.body.appendChild(sparkleLayer);
    }
    moonCanvas.animate([{ filter: 'brightness(1)' }, { filter: 'brightness(1.3)', offset: .2 }, { filter: 'brightness(1)' }],
                       { duration: 700, easing: 'ease-out' });
    var count = 9 + Math.floor(Math.random() * 4);
    for (var i = 0; i < count && liveSparkles < MAX_SPARKLES; i++) sparkle(i, count);
  }

  function sparkle(i, count) {
    var s = document.createElement('span');
    var star = Math.random() < .6;
    var size = star ? rand(7, 14) : rand(3, 6);
    var angle = (i + rand(0, .8)) / count * TAU;        // spread round the moon, a little uneven
    var from = MOON_R * rand(.5, .95), to = MOON_R + rand(14, 46);
    var cx = Math.cos(angle), cy = Math.sin(angle);
    var dx = cx * (to - from), dy = cy * (to - from) + rand(4, 12);   // drifting down a touch as it fades
    var spin = rand(-120, 120);
    s.className = 'sparkle ' + (star ? 'star' : 'glint');
    s.style.left = (moonSpot.x + cx * from - size / 2) + 'px';
    s.style.top = (moonSpot.y + cy * from - size / 2) + 'px';
    s.style.width = s.style.height = size + 'px';
    s.style.color = SPARKLE_COLOURS[Math.floor(Math.random() * SPARKLE_COLOURS.length)];
    sparkleLayer.appendChild(s);
    liveSparkles++;
    function at(p, scale, turn) {
      return 'translate(' + (dx * p).toFixed(1) + 'px, ' + (dy * p).toFixed(1) + 'px) scale(' + scale + ') rotate(' + (spin * turn).toFixed(0) + 'deg)';
    }
    var flicker = rand(.3, .6);                          // how far it dims mid-flight: the twinkle
    var a = s.animate([
      { transform: at(0, .2, 0), opacity: 0 },
      { transform: at(.35, 1, .35), opacity: 1, offset: .2 },
      { transform: at(.6, .85, .6), opacity: flicker, offset: .45 },
      { transform: at(.78, .9, .78), opacity: 1, offset: .62 },
      { transform: at(1, .3, 1), opacity: 0 }
    ], { duration: rand(650, 1050), delay: rand(0, 90), easing: 'cubic-bezier(.2, .7, .35, 1)', fill: 'both' });
    a.onfinish = a.oncancel = function () {
      if (s.parentNode) { s.parentNode.removeChild(s); liveSparkles--; }
    };
  }

  // A press on the moon is for the moon alone. The sky sits behind the page, so left to itself
  // the browser treats it as a press on the page there: a double-click selects the nearest words
  // (the Scoring heading, say), a triple-click a whole block, and focus moves. Cancelling the
  // press's default stops all of that; the moon's own click still comes.
  document.addEventListener('mousedown', function (e) {
    if (overMoon(e)) e.preventDefault();
  });

  // Whether the last press was a mouse or a finger: a click event doesn't say, and the mouse
  // can click without moving first (so it isn't always known to be over the moon).
  var pressedWith = 'mouse';
  document.addEventListener('pointerdown', function (e) { pressedWith = e.pointerType || 'mouse'; }, true);

  document.addEventListener('click', function (e) {
    var over = overMoon(e), dev = devMode(), mouse = pressedWith === 'mouse';
    if (labelPinned && !(over && dev)) {               // the next tap, anywhere, puts it away
      labelPinned = false;
      labelMoon();
      return;
    }
    if (!over) return;
    if (dev) {                                          // dev: step to the next phase
      previewStep += e.shiftKey ? -1 : 1;
      if (previewStep > 7) previewStep = -1;
      if (previewStep < -1) previewStep = 7;
      TenK.Storage.setItem(MOON_KEY, String(previewStep));
      drawMoon(previewDate());
    } else if (mouse) {
      twinkle();                                        // a mouse click in an ordinary game: the easter egg
    }
    if (mouse) labelHover = true;                       // (it's over the moon, moved there or not)
    else labelPinned = true;                            // a tap: keep the label showing
    labelMoon();
  });
  document.addEventListener('pointermove', function (e) {
    if (e.pointerType !== 'mouse' && !labelHover) return;
    var over = e.pointerType === 'mouse' && overMoon(e);
    root.classList.toggle('moon-hover', over && devMode());   // a hand only where clicking does something
    if (over !== labelHover) { labelHover = over; labelMoon(); }
  }, { passive: true });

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
    if (Math.floor(Date.now() / 3600000) !== moonDrawnFor) drawMoon(previewDate());
    placeMoon();
    if (!canvas) {
      sky = document.getElementById('sky');
      if (!sky) return;
      canvas = document.createElement('canvas');
      canvas.className = 'sky-stars';
      sky.insertBefore(canvas, sky.firstChild);
      ctx = canvas.getContext('2d');
      resize();
      // The sky can change size without the window resizing: wider or narrower when the page's
      // scrollbar comes or goes, taller when the game measures the screen's real height (see
      // .sky in css/style.css). Redrawn at the new size so the stars are never stretched.
      if (window.ResizeObserver) new ResizeObserver(function () {
        var box = sky.getBoundingClientRect();
        if (Math.round(box.width) !== width || Math.round(box.height) !== height) { resize(); placeMoon(); }
      }).observe(sky);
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
    /** For testing: the centre of the moon's disc as the stars know it (where they're cut out). */
    moonSpot: function () { return moonSpot && { x: moonSpot.x, y: moonSpot.y }; },
    /** For testing: launch a shooting star now. */
    meteor: function () { if (canvas) launchMeteor(performance.now()); return meteors.length; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})(window.TenK = window.TenK || {});
