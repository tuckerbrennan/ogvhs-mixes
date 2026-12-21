// OGVHS Mixes service worker: makes the site installable and fast/offline-tolerant.
// Audio is never touched (range requests go straight to the network/CDN).
const V = 'ogvhs-20261218105000';
const SHELL = ['/', '/static/style.css', '/static/app.js', '/mixes.json', '/manifest.webmanifest'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/audio/') || u.pathname.startsWith('/api/')) return;
  // Network first, cache fallback, for pages and data; cache first for static/art.
  const cacheFirst = u.pathname.startsWith('/static/') || u.pathname.startsWith('/art/');
  e.respondWith((async () => {
    const c = await caches.open(V);
    if (cacheFirst) {
      const hit = await c.match(e.request);
      if (hit) return hit;
    }
    try {
      const r = await fetch(e.request);
      if (r.ok) c.put(e.request, r.clone());
      return r;
    } catch (err) {
      return (await c.match(e.request)) || (await c.match('/')) || Response.error();
    }
  })());
});
