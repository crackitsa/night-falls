// Night Falls service worker: keeps the app shell available so it opens like an app.
// Pages are network-first (always the newest version when online); live game data is never cached.
const CACHE = 'nightfalls-v1';
const SHELL = ['/app', '/style.css', '/avatars.js', '/qrcode.js', '/icon.svg', '/icon-192.png', '/manifest.webmanifest'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname === '/events') return;
  const isPage = e.request.mode === 'navigate';
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok && (SHELL.includes(u.pathname))) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(isPage ? '/app' : e.request).then(r => r || new Response('Offline. Connect to the internet to play Night Falls.', { status: 503, headers: { 'Content-Type': 'text/plain' } })))
  );
});
