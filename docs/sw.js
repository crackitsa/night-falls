// Night Falls offline cache. Network first, cache as fallback.
const CACHE = 'nightfalls-a94aa3b4';
const SHELL = ['./', 'index.html', 'style.css', 'avatars.js', 'qrcode.js', 'peerjs.min.js', 'engine.js', 'unlock.js', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'tv.html', 'manifest.webmanifest'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
