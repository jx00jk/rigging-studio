// Rigging Studio service worker.
// Strategy: precache the app shell on install; afterwards serve from cache first,
// falling back to the network and caching successful responses (vendored three.js
// files and the sample model included) so the app works offline after first use.
// Bump CACHE_VERSION whenever app files change so phones pick up the update.

const CACHE_VERSION = 'rigging-studio-v28';

const SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './src/main.js',
  './src/i18n.js',
  './src/fileTypes.js',
  './src/stats.js',
  './src/project.js',
  './src/projectio.js',
  './src/viewport.js',
  './src/importer.js',
  './src/rig/registry.js',
  './src/armature/math.js',
  './src/armature/skeleton.js',
  './src/armature/store.js',
  './src/armature/view.js',
  './src/armature/ui.js',
  './src/armature/direct.js',
  './src/armature/direct-classic.js',
  './src/gizmo/geometry.js',
  './src/gizmo/move.js',
  './src/gizmo/rotate-math.js',
  './src/gizmo/rotate.js',
  './src/gizmo/trail.js',
  './src/skin/data.js',
  './src/skin/runtime.js',
  './src/skin/ui.js',
  './assets/test_mannequin.glb',
  './assets/test_human.glb',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(SHELL))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  event.respondWith(
    // Look only in the current cache. caches.match() searches every cache and
    // could return a stale file left over from an older version.
    caches.open(CACHE_VERSION).then((cache) => cache.match(req)).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((res) => {
          if (res && (res.ok || res.type === 'opaque')) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => {
          if (req.mode === 'navigate') return caches.open(CACHE_VERSION).then((c) => c.match('./index.html'));
          return Response.error();
        });
    })
  );
});
