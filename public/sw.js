// Service worker for the installed app. Always tries the network first so the pool data and the
// site are never stale; the saved copy is only used when the phone is offline. Live scores
// (/api/...) and other websites (team logos) are never cached here.
const CACHE = 'lg-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  const key = url.origin + url.pathname; // ignore ?cache-busting so offline lookups still match
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
        return res;
      })
      .catch(() => caches.match(key).then((r) => r || Response.error())),
  );
});
