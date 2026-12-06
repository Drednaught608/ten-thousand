/*
 * Ten Thousand: localStorage persistence.
 * Keys are prefixed so they don't collide with other projects on the same
 * GitHub Pages origin (username.github.io is shared by every repo).
 */
(function (TenK) {
  'use strict';

  var KEYS = {
    session: 'tenthousand.session.v1',
    records: 'tenthousand.records.v1',
    settings: 'tenthousand.settings.v1'
  };
  var MAX_GAMES = 500;

  function read(key) {
    try {
      var raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function write(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function remove(key) {
    try { window.localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  function available() {
    try {
      var k = 'tenthousand.__test';
      window.localStorage.setItem(k, '1');
      window.localStorage.removeItem(k);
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
    available: available,
    loadSession: function () { return read(KEYS.session); },
    saveSession: function (state) { return write(KEYS.session, state); },
    clearSession: function () { remove(KEYS.session); },
    loadRecords: loadRecords,
    addGame: addGame,
    clearRecords: function () { remove(KEYS.records); },
    loadSettings: function () { return read(KEYS.settings); },
    saveSettings: function (s) { return write(KEYS.settings, s); }
  };
})(window.TenK = window.TenK || {});
