/*
 * Ten Thousand: service worker, so the installed game also works offline.
 *
 * Only runs when the page is served over http(s), such as GitHub Pages. Browsers
 * don't run service workers for pages opened from file://, and js/app.js doesn't
 * try to register it there, so playing from a local file is unaffected.
 *
 * Network first: every request goes to the network as normal, and a copy of the
 * answer is kept. The copy is only used when the network fails (offline). So a
 * new version shows up as soon as it's published, and edits you're testing are
 * never hidden behind an old cached copy.
 *
 * VERSION is updated together with the ?v= links in index.html by
 * tools/bump-version.py; a new version starts a fresh cache and drops the old one.
 */
var VERSION = '23';
var CACHE = 'tenthousand-' + VERSION;

// Everything the game needs to start offline. (The MP3s are only a fallback, so
// they're cached when they're actually used.)
var SHELL = [
  './',
  'index.html',
  'css/style.css',
  'js/scoring.js',
  'js/storage.js',
  'js/game.js',
  'js/ai.js',
  'js/dice.js',
  'sounds/sounds.js',
  'js/sound.js',
  'js/app.js',
  'js/dev.js',
  'js/sky.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
  'img/moon.jpg'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE)
      .then(function (cache) { return cache.addAll(SHELL); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) {
        return k.indexOf('tenthousand-') === 0 && k !== CACHE;
      }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  event.respondWith(
    fetch(req).then(function (res) {
      // Keep a copy of complete, same-site answers (not partial audio ranges).
      if (res && res.status === 200 && res.type === 'basic') {
        var copy = res.clone();
        caches.open(CACHE).then(function (cache) { return cache.put(req, copy); }).catch(function () {});
      }
      return res;
    }).catch(function () {
      // Offline: answer from the cache. Ignore ?v= and ?dev so any version of a file matches.
      return caches.match(req, { ignoreSearch: true }).then(function (hit) {
        if (hit) return hit;
        if (req.mode === 'navigate') return caches.match('index.html', { ignoreSearch: true });
        return Response.error();
      });
    })
  );
});
