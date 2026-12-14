/*
 * Ten Thousand: sound effects.
 *
 * Sounds play through the Web Audio API from sounds/sounds.js, which holds the
 * MP3 files in sounds/ as base64 text. A plain <script> file loads from file://
 * too, where fetch() of the MP3s would be blocked.
 *
 * Why Web Audio rather than <audio> elements: mobile Safari only lets a new
 * <audio> element play during a tap, so sounds started by a timer (every
 * computer turn) were dropped, and <audio> also starts late on phones. An
 * AudioContext only needs unlocking once, by any tap or key press, and after
 * that it plays straight away with no gesture. If Web Audio or the bundle is
 * missing, sounds fall back to <audio> elements playing the MP3 files.
 *
 * Rebuild the files with tools/build-sounds.py (--bundle after replacing an MP3).
 */
(function (TenK) {
  'use strict';

  var NAMES = ['roll-1', 'roll-2', 'roll-3', 'roll-4', 'roll-5', 'roll-6', 'pass', 'bust', 'pointers',
               'three-kind', 'three-ones', 'straight', 'six-kind', 'game-over',
               'twinkle-1', 'twinkle-2', 'twinkle-3', 'shake-1', 'shake-2', 'shake-3'];
  var VOLUME = { pass: 0.85, bust: 0.7, pointers: 0.7, 'three-kind': 0.6, 'three-ones': 0.7, straight: 0.7, 'six-kind': 0.8, 'game-over': 0.7,
                 'twinkle-1': 0.5, 'twinkle-2': 0.5, 'twinkle-3': 0.5,    // the moon's easter egg: soft, never louder than the game
                 'shake-1': 0.6, 'shake-2': 0.6, 'shake-3': 0.6 };        // tapping the title's die: a little rattle
  var DEFAULT_VOLUME = 0.9;
  var KEY = 'tenthousand.sound.v1';

  var Ctx = window.AudioContext || window.webkitAudioContext;
  var Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  var data = TenK.SoundData || {};

  var waking = 0;        // > 0 while a resume() is under way (a counter, so an older one can't clear a newer one)
  var queued = [];       // sources started while waking
  var ctx = null;        // the AudioContext, made as the page opens (or on the first tap)
  var master = null;     // the gain every sound goes through: the volume setting
  var buffers = {};      // name -> decoded AudioBuffer
  var failed = {};       // name -> true when it couldn't be decoded (use <audio> instead)
  var elements = {};     // name -> <audio> element for the fallback

  /*
   * Volume: 0 to 100, where 0 is muted. The header button steps through four levels
   * (STEPS: high, medium, low, mute, then back to high) and the Settings slider sets any
   * value in between. It's saved under KEY as a number; older saves hold 'on' (full volume)
   * or 'off' (muted), and those still load.
   */
  var STEPS = [100, 66, 33, 0];
  var volume = 100;
  // Goes through storage.js, so ?dev mode stays out of localStorage. (Checked in case a cached
  // older storage.js without getItem is loaded alongside this file.)
  var Store = TenK.Storage || {};
  function parseVolume(v) {
    if (v === 'off') return 0;
    if (v == null || v === 'on' || !/^\d{1,3}$/.test(v)) return 100;
    return Math.min(100, Number(v));
  }
  if (Store.getItem) volume = parseVolume(Store.getItem(KEY));
  function muted() { return volume === 0; }

  /** 0 = muted, 1 = low, 2 = medium, 3 = high: which icon the button shows. */
  function levelOf(v) { return v === 0 ? 0 : v <= 40 ? 1 : v <= 75 ? 2 : 3; }

  // Loudness is heard roughly on a log scale, so the slider's middle is made quieter than half
  // power: 66% plays at about 0.44, 33% at about 0.11.
  function masterGain() { return Math.pow(volume / 100, 2); }

  function volumeOf(name) { return VOLUME[name] != null ? VOLUME[name] : DEFAULT_VOLUME; }

  function toArrayBuffer(b64) {
    var bin = window.atob(b64), n = bin.length, bytes = new Uint8Array(n);
    for (var i = 0; i < n; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  // Older Safari only has the callback form of decodeAudioData, newer browsers also return a promise.
  // `missingOnly`: just the sounds not decoded yet (a decoded sound plays in any AudioContext).
  function decodeAll(context, missingOnly) {
    NAMES.forEach(function (name) {
      if (!data[name] || (missingOnly && buffers[name])) return;
      var ok = function (buf) { buffers[name] = buf; delete failed[name]; };
      var bad = function () { if (!buffers[name]) failed[name] = true; };
      try {
        var p = context.decodeAudioData(toArrayBuffer(data[name]), ok, bad);
        if (p && typeof p.catch === 'function') p.catch(bad);
      } catch (e) { bad(); }
    });
  }

  /** Make the AudioContext and the master volume that every sound passes through. */
  function makeContext() {
    var c = new Ctx();
    ctx = c;
    try {
      master = ctx.createGain();
      master.gain.value = masterGain();
      master.connect(ctx.destination);
    } catch (e) { master = null; }
    // The system pausing or interrupting it while it was playing (a call, an alarm, another
    // app's sound) can leave it broken: see `stale` below.
    var wasRunning = c.state === 'running';
    if (c.addEventListener) {
      c.addEventListener('statechange', function () {
        if (c !== ctx) return;
        if (wasRunning && c.state !== 'running') stale = true;
        wasRunning = c.state === 'running';
      });
    }
    // Any sound not decoded yet (the early decode in predecode failed, say), decoded just after
    // this, not during it: this runs inside a tap, which shouldn't wait on decoding.
    setTimeout(function () { if (c === ctx) decodeAll(c, true); }, 0);
  }

  /*
   * Phones can lose sound without saying so. After the game has been in the background, or the
   * system took the speaker for a moment (a call, an alarm, another app's sound, headphones
   * plugged in), iPhones especially can leave the audio "running" but silent, or stuck paused,
   * and waking it doesn't help: only a new one does.
   *
   *  - Back from the background (the page hidden, then shown again; not just the page opening):
   *    a fresh one is made right then, as the game comes back on screen, keeping the sounds
   *    already decoded. Making one takes a moment (around 10ms, more on a slow phone), which
   *    goes unnoticed there but would be felt as a lag on a tap. It waits, paused, and the
   *    first tap or key press wakes it, which is instant (the same as when the page opens).
   *  - Interrupted by the system while on screen (rarer): marked `stale`, and swapped for a
   *    fresh one at the next tap or key press, since browsers may not let one start before.
   *
   * Nothing extra happens on other taps, and nothing runs in the background. A computer's
   * audio doesn't go quiet like that, so there it's only woken up, as before.
   */
  var stale = false;
  var wentAway = false;   // the page was hidden after the audio was set up
  var nav = window.navigator || {};
  var touchDevice = (nav.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;

  function rebuild() {
    var old = ctx;
    try { makeContext(); } catch (e) { ctx = old; return; }   // keep the old one if a new one can't be made
    waking = 0;
    queued = [];
    if (old && old.close) { try { var p = old.close(); if (p && p.catch) p.catch(function () {}); } catch (e) { /* closed */ } }
  }

  /** Back on the page: try to wake the audio straight away (some browsers allow it without a tap). */
  function wakeQuietly() {
    if (!ctx || ctx.state === 'running' || ctx.state === 'closed') return;
    try { var p = ctx.resume(); if (p && p.catch) p.catch(function () {}); } catch (e) { /* the next tap does it */ }
  }

  /** Back from the background: on a phone, a fresh one now (see above); then try to wake it. */
  function cameBack() {
    if (touchDevice && ctx && !muted()) { stale = false; rebuild(); }
    wakeQuietly();
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { if (ctx) wentAway = true; return; }
    if (wentAway) { wentAway = false; cameBack(); }
    else wakeQuietly();
  });
  if (window.addEventListener) {
    window.addEventListener('pageshow', function (e) {   // brought back from the back/forward cache
      if (e && e.persisted && ctx) cameBack();
    });
  }

  // Decode up front without an AudioContext, so the very first roll already has its sound ready.
  function predecode() {
    if (!Ctx || !Offline) return;
    try { decodeAll(new Offline(2, 1, 44100)); } catch (e) { /* decoded later, when the context is made */ }
  }

  // Waking the context up is asynchronous: a tap on Roll both wakes it (unlock) and asks for
  // the dice sound (play) before it has finished waking. Sounds asked for during that moment
  // are queued and play as soon as it's running; if waking fails they're dropped, so stale
  // sounds never pile up.

  /**
   * Called on every tap, click and key press. The first one creates the AudioContext (browsers
   * only let it start during a gesture). Later ones resume it if the system suspended it, for
   * example after a phone call or while the tab was in the background.
   */
  function unlock() {
    if (!Ctx) return;
    if (!ctx) {
      // Also decodes with the live context, in case the offline copies aren't usable.
      try { makeContext(); } catch (e) { Ctx = null; return; }
    } else if (stale) {
      // The first tap since the audio may have gone quiet (see `stale`): a fresh one on phones
      // (or anywhere, if the old one was closed), just woken up on computers.
      stale = false;
      if (touchDevice || ctx.state === 'closed') rebuild();
    }
    if (ctx.state === 'running') return;
    try {
      var token = ++waking;
      var settle = function (ok) {
        if (token !== waking) return;          // a newer resume() is in charge now
        waking = 0;
        if (!ok || ctx.state !== 'running') queued.forEach(function (src) { try { src.stop(); } catch (e) { /* ignore */ } });
        queued = [];
      };
      var p = ctx.resume();
      if (p && typeof p.then === 'function') p.then(function () { settle(true); }, function () { settle(false); });
      else settle(ctx.state === 'running');
      // Older iOS also wants a sound started inside the gesture: one silent sample.
      var s = ctx.createBufferSource();
      s.buffer = ctx.createBuffer(1, 1, 22050);
      s.connect(ctx.destination);
      s.start(0);
    } catch (e) { /* try again on the next gesture */ }
  }

  /**
   * Try to have sound from the moment the page opens, not just from the first tap, so a game
   * reloaded on the computer's turn isn't silent. Whether that's allowed is up to the browser:
   * Chrome and Edge let a site you've played on before start sound by itself, and others carry
   * a click over a reload. Where it isn't allowed (Safari, every iPhone browser), the context
   * just waits, paused, and the first tap or key press anywhere on the page wakes it (unlock).
   * Nothing is queued in the meantime, so no pile of old sounds plays at that first tap.
   */
  function startEarly() {
    if (!Ctx || ctx || muted()) return;
    try { makeContext(); } catch (e) { ctx = null; }
  }

  ['touchend', 'pointerdown', 'mousedown', 'keydown', 'click'].forEach(function (type) {
    document.addEventListener(type, unlock, { capture: true, passive: true });
  });

  function playElement(name, from) {
    if (typeof Audio === 'undefined') return null;
    try {
      if (!elements[name]) {
        elements[name] = new Audio('sounds/' + name + '.mp3');
        elements[name].preload = 'auto';
      }
      var a = elements[name].cloneNode();
      a.volume = Math.min(1, volumeOf(name) * masterGain());
      if (from) { try { a.currentTime = from; } catch (e) { /* plays from the start instead */ } }
      var p = a.play();
      // Browsers refuse audio until the page has had a click or key press; that's fine to ignore.
      if (p && typeof p.catch === 'function') p.catch(function () {});
      return a;
    } catch (e) { return null; }   // no audio support
  }

  /**
   * Start a sound, `from` seconds into it (0: the whole thing). Returns what's playing (an
   * audio source or an <audio> element), so it can be stopped, or null if nothing started.
   */
  function start(name, from) {
    if (muted() || NAMES.indexOf(name) < 0) return null;
    var webAudio = Ctx && data[name] && !failed[name];
    if (!webAudio) return playElement(name, from);
    // Before the first gesture, or while suspended with nothing waking it, skip the sound
    // rather than queue it: a suspended context would play every queued sound at once when it
    // resumes much later. While it's waking (the first tap), queue it instead (see unlock).
    if (!ctx || !buffers[name]) return null;
    var wakingUp = ctx.state !== 'running';
    if (wakingUp && !waking) return null;
    try {
      var src = ctx.createBufferSource();
      var gain = ctx.createGain();
      src.buffer = buffers[name];
      gain.gain.value = volumeOf(name);
      src.connect(gain);
      gain.connect(master || ctx.destination);
      src.start(0, from || 0);
      if (wakingUp) queued.push(src);
      return src;
    } catch (e) { return null; }
  }

  /** Play a sound. Overlapping plays are fine. */
  function play(name) { start(name, 0); }

  /*
   * The volume preview: a two-dice roll, as loud as the dice in the game, so the level you
   * choose is the level you'll hear. It starts just before the dice hit the table, skipping
   * the clip's hand rattle (the first hit is 0.40s in: LEAD in tools/build-sounds.py), so it
   * sounds the moment you click. A new preview cuts off the one before, so clicking through
   * the levels doesn't pile up dice.
   */
  var PREVIEW = 'roll-2', PREVIEW_FROM = 0.36;
  var previewing = null;
  function preview() {
    if (previewing) {
      try { if (previewing.stop) previewing.stop(); else previewing.pause(); } catch (e) { /* already over */ }
      previewing = null;
    }
    previewing = start(PREVIEW, PREVIEW_FROM);   // (nothing when muted: the silence is the preview)
  }

  /** Set the volume (0 to 100, 0 is muted) and save it. Sounds already playing change too. */
  function setVolume(v) {
    v = Math.round(Number(v));
    volume = isFinite(v) ? Math.max(0, Math.min(100, v)) : 100;
    if (Store.setItem) Store.setItem(KEY, String(volume));
    if (master) { try { master.gain.value = masterGain(); } catch (e) { /* ignore */ } }
    if (!muted()) unlock();   // changing the volume is a tap or key press, so it can wake the context
  }

  /** The header button: high, medium, low, mute, then high again. A level set with the slider
   *  moves on to the next step below it. */
  function stepVolume() {
    var level = levelOf(volume);
    setVolume(level === 0 ? STEPS[0] : STEPS[4 - level]);
    return volume;
  }

  /** Another tab changed the volume: pick it up without saving it again. */
  function reload() {
    if (!Store.getItem) return;
    volume = parseVolume(Store.getItem(KEY));
    if (master) { try { master.gain.value = masterGain(); } catch (e) { /* ignore */ } }
  }

  TenK.Sound = {
    play: play,
    /** Play the volume preview at the current level (see PREVIEW). */
    preview: preview,
    volume: function () { return volume; },
    setVolume: setVolume,
    stepVolume: stepVolume,
    /** 0 = muted, 1 = low, 2 = medium, 3 = high (the bands the header icon shows). */
    level: function () { return levelOf(volume); },
    reload: reload,
    /** The storage key the volume is saved under (other tabs watch it). */
    key: KEY,
    setMuted: function (m) { setVolume(m ? 0 : STEPS[0]); },
    isMuted: muted,
    /** 'webaudio' or 'audio-element': which way sounds are played (for testing). */
    mode: function () { return Ctx && Object.keys(data).length ? 'webaudio' : 'audio-element'; },
    /** 'running', 'suspended' (waiting for a tap), or 'none' (not made yet) (for testing). */
    state: function () { return ctx ? ctx.state : 'none'; }
  };

  predecode();
  startEarly();
})(window.TenK = window.TenK || {});
