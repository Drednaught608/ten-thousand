/*
 * Ten Thousand: sound effects.
 * Plays the MP3 files in sounds/ through <audio> elements, which (unlike
 * fetch + Web Audio) also works when the page is opened from file://.
 * Rebuild them with tools/build-sounds.py, or replace any of them
 * with a recording of the same name.
 */
(function (TenK) {
  'use strict';

  var FILES = {
    'roll-1': 'sounds/roll-1.mp3',
    'roll-2': 'sounds/roll-2.mp3',
    'roll-3': 'sounds/roll-3.mp3',
    'roll-4': 'sounds/roll-4.mp3',
    'roll-5': 'sounds/roll-5.mp3',
    'roll-6': 'sounds/roll-6.mp3',
    'pass': 'sounds/pass.mp3',
    'bust': 'sounds/bust.mp3',
    'pointers': 'sounds/pointers.mp3'
  };
  var VOLUME = { pass: 0.85, bust: 0.7, pointers: 0.7 };
  var DEFAULT_VOLUME = 0.9;
  var KEY = 'tenthousand.sound.v1';

  var cache = {};
  var muted = false;
  try { muted = window.localStorage.getItem(KEY) === 'off'; } catch (e) { /* storage blocked: sound stays on */ }

  function base(name) {
    if (!cache[name]) {
      var a = new Audio(FILES[name]);
      a.preload = 'auto';
      cache[name] = a;
    }
    return cache[name];
  }

  /** Play a sound. Overlapping plays are fine; each one uses its own copy of the element. */
  function play(name) {
    if (muted || !FILES[name] || typeof Audio === 'undefined') return;
    try {
      var a = base(name).cloneNode();
      a.volume = VOLUME[name] != null ? VOLUME[name] : DEFAULT_VOLUME;
      var p = a.play();
      // Browsers refuse audio until the page has had a click or key press; that's fine to ignore.
      if (p && typeof p.catch === 'function') p.catch(function () {});
    } catch (e) { /* no audio support */ }
  }

  function preload() {
    if (typeof Audio === 'undefined') return;
    Object.keys(FILES).forEach(base);
  }

  function setMuted(m) {
    muted = !!m;
    try { window.localStorage.setItem(KEY, muted ? 'off' : 'on'); } catch (e) { /* ignore */ }
  }

  TenK.Sound = {
    play: play,
    preload: preload,
    setMuted: setMuted,
    isMuted: function () { return muted; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', preload);
  else preload();
})(window.TenK = window.TenK || {});
