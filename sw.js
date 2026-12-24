/* What's The Price? service worker (24 Dec 2026, for the Android app / install prompt).
   Deliberately simple: it caches nothing but the offline page, so the game is never served stale.
   Page loads go to the network as normal; only if that fails is the offline page shown. */
const OFFLINE = '/offline.html', CACHE = 'wtp-offline-1';
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.add(OFFLINE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
});
