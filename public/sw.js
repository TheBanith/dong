/* Dong — basic service worker (task T0.5).
 *
 * HARD RULE (constitution P3/P9/P10): NEVER cache API responses or any
 * financial data. v1 has no offline mode. This worker only precaches the
 * app shell's static assets (fonts) and passes everything else to the
 * network untouched.
 */
const CACHE = "dong-static-v1";
const STATIC_ASSETS = ["/fonts/Vazirmatn-Regular.woff2", "/fonts/Vazirmatn-Bold.woff2"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(STATIC_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  // Static build assets & fonts: cache-first. Everything else (pages, API):
  // network only — no caching of financial data, ever.
  if (url.pathname.startsWith("/fonts/") || url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(event.request).then((hit) => hit ?? fetch(event.request)),
    );
  }
});
