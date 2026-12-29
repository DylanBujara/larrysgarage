// Service worker for the installed app. Always tries the network first so the pool data and the
// site are never stale; the saved copy is only used when the phone is offline. Live scores
// (/api/...) and other websites (team logos) are never cached here.
// If this caching logic changes, bump CACHE so phones drop the old copies.
const CACHE = 'lg-v2';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k != CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  ),
);

// iPhone Safari refuses to show a page that a service worker answered with a redirected response
// (it shows a blank white screen), so hand back a fresh, non-redirected copy instead.
const clean = (res) =>
  res.redirected ? res.blob().then((b) => new Response(b, { status: res.status, statusText: res.statusText, headers: res.headers })) : res;

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  const key = url.origin + url.pathname; // ignore ?cache-busting so offline lookups still match
  e.respondWith(
    fetch(req)
      .then(clean)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {}); }
        return res;
      })
      .catch(() =>
        caches.match(key).then((r) => r || (req.mode == 'navigate' ? caches.match(url.origin + '/') : null)).then(
          (r) => r || new Response('<!doctype html><meta name="viewport" content="width=device-width"><body style="background:#0a0d14;color:#eef2f8;font:16px system-ui;padding:24px">Larry\'s Garage can\'t load right now. Check your internet connection and try again.', { status: 503, headers: { 'content-type': 'text/html' } }),
        ),
      ),
  );
});
