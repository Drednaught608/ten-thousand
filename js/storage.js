/*
 * Ten Thousand: localStorage persistence.
 * Keys are prefixed so they don't collide with other projects on the same
 * GitHub Pages origin (username.github.io is shared by every repo).
 *
 * Dev mode (?dev in the address, see js/dev.js) is for testing only, so it never
 * touches localStorage. Saves, records, settings and the volume go to
 * sessionStorage instead: they survive a reload (handy while changing code), but
 * belong to that one tab and are gone when it closes. If sessionStorage is
 * blocked, dev mode keeps them in memory until the page reloads.
 */
(function (TenK) {
  'use strict';

  var KEYS = {
    session: 'tenthousand.session.v1',
    records: 'tenthousand.records.v1',
    settings: 'tenthousand.settings.v1',   // the last new-game setup: players, target, opening minimum
    prefs: 'tenthousand.prefs.v1'          // the Settings popup: computer speed
  };
  var MAX_GAMES = 500;

  var search = window.location.search;
  var DEV = /[?&]dev(=[^&]*)?(&|$)/.test(search) && !/[?&]dev=(0|off|false)(&|$)/.test(search);
  var memory = {};
  var memoryStore = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(memory, k) ? memory[k] : null; },
    setItem: function (k, v) { memory[k] = String(v); },
    removeItem: function (k) { delete memory[k]; }
  };
  var devStore = null;
  if (DEV) {
    try {
      window.sessionStorage.setItem('tenthousand.__test', '1');
      window.sessionStorage.removeItem('tenthousand.__test');
      devStore = window.sessionStorage;
    } catch (e) {
      devStore = memoryStore;
    }
  }
  var frozen = false;   // set by resetDev(), so nothing is written again before the reload
  function store() { return DEV ? devStore : window.localStorage; }

  /**
   * Dev mode only: wipe this tab's dev game, records, settings, volume and chosen
   * faces (every tenthousand.* key in sessionStorage), then stop saving until the page
   * reloads. Never touches localStorage. Returns false outside dev mode.
   */
  function resetDev() {
    if (!DEV) return false;
    try {
      if (devStore === memoryStore) {
        memory = {};
      } else {
        var keys = [];
        for (var i = 0; i < devStore.length; i++) {
          var k = devStore.key(i);
          if (k && k.indexOf('tenthousand.') === 0) keys.push(k);
        }
        keys.forEach(function (k) { devStore.removeItem(k); });
      }
    } catch (e) { /* nothing more we can do */ }
    frozen = true;
    return true;
  }

  function read(key) {
    try {
      var raw = store().getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function write(key, value) {
    if (frozen) return true;
    try {
      store().setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function remove(key) {
    try { store().removeItem(key); } catch (e) { /* ignore */ }
  }

  function available() {
    try {
      var k = 'tenthousand.__test';
      store().setItem(k, '1');
      store().removeItem(k);
      return true;
    } catch (e) {
      return false;
    }
  }

  function loadRecords() {
    var r = read(KEYS.records);
    if (!r || !Array.isArray(r.games)) r = { games: [] };
    return r;
  }

  function addGame(summary) {
    var r = loadRecords();
    var exists = r.games.some(function (g) { return g.id === summary.id; });
    if (!exists) {
      r.games.unshift(summary);
      if (r.games.length > MAX_GAMES) r.games.length = MAX_GAMES;
      write(KEYS.records, r);
    }
    return r;
  }

  TenK.Storage = {
    /** True with ?dev in the address: nothing is read from or written to localStorage. */
    devMode: DEV,
    /** In dev mode: 'session' (this tab's sessionStorage) or 'memory' (sessionStorage blocked). */
    devStore: DEV ? (devStore === memoryStore ? 'memory' : 'session') : null,
    /** The key the game in progress is saved under (other tabs watch it for changes). */
    sessionKey: KEYS.session,
    available: available,
    /** Plain string values (used for the volume and the dev menu's chosen faces). */
    getItem: function (k) { try { return store().getItem(k); } catch (e) { return null; } },
    setItem: function (k, v) {
      if (frozen) return true;
      try { store().setItem(k, v); return true; } catch (e) { return false; }
    },
    resetDev: resetDev,
    loadSession: function () { return read(KEYS.session); },
    saveSession: function (state) { return write(KEYS.session, state); },
    clearSession: function () { remove(KEYS.session); },
    loadRecords: loadRecords,
    addGame: addGame,
    clearRecords: function () { remove(KEYS.records); },
    loadSettings: function () { return read(KEYS.settings); },
    saveSettings: function (s) { return write(KEYS.settings, s); },
    /** Preferences from the Settings popup ({ cpuSpeed }), or null. */
    loadPrefs: function () { var p = read(KEYS.prefs); return p && typeof p === 'object' && !Array.isArray(p) ? p : null; },
    savePrefs: function (p) { return write(KEYS.prefs, p); },
    prefsKey: KEYS.prefs
  };
})(window.TenK = window.TenK || {});
