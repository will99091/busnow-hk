const CACHE_NAME = 'busnow-static-v21';
const STATIC_ASSETS = ['/', '/manifest.webmanifest', '/icon.svg', '/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(STATIC_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  // Never intercept SEO/GEO crawler files or live ETA/health/route-detail APIs
  if (
    url.pathname === '/robots.txt' ||
    url.pathname === '/sitemap.xml' ||
    url.pathname === '/llms.txt' ||
    url.pathname === '/llm.md' ||
    (url.pathname.startsWith('/api/') && url.pathname !== '/api/transit/routes-lite')
  ) {
    return;
  }

  // Stale-While-Revalidate for HTML navigation & routes-lite catalog:
  // Serves cached app shell / catalog in ~5ms (0s cold start even if Cloud Run sleeps!),
  // while silently refreshing in the background.
  if (request.mode === 'navigate' || url.pathname === '/api/transit/routes-lite') {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cacheKey = request.mode === 'navigate' ? '/' : request;
        const cached = await cache.match(cacheKey);
        const networkPromise = fetch(request)
          .then((res) => {
            if (res.ok) cache.put(cacheKey, res.clone());
            return res;
          })
          .catch(() => cached);
        return cached || networkPromise;
      })
    );
    return;
  }

  // Cache-first for immutable hashed Vite bundles & icons
  if (url.pathname.startsWith('/assets/') || url.pathname.endsWith('.png') || url.pathname.endsWith('.svg')) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return res;
          })
      )
    );
  }
});
