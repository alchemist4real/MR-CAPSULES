/*
 * MR Capsules service worker. Cache version: mrc-v1
 *
 * What is cached, and how:
 *  - Navigations (HTML pages): network-first, using navigation preload when
 *    available. If there is no answer within 4 s or the network fails, the
 *    cached page for the path is served, else the cached "/". Only ok,
 *    non-redirected, basic responses are stored, keyed by path (no query
 *    string). /admin is never stored.
 *  - Same-origin static files: images and fonts are stale-while-revalidate;
 *    JS/CSS are network-first (4 s) so they always match the fresh HTML.
 *  - Versioned CDN libraries (jsdelivr /npm/ with a version, cdnjs): cache-first.
 *  - Module content (jsdelivr /gh/ and raw.githubusercontent.com .../content/):
 *    network-first with a 6 s timeout, falling back to cache. Keyed without the
 *    query string (the app adds cache-busting params). Only ok responses stored.
 *  - Covers (same hosts, path contains /cover/): cache-first, keyed without the
 *    query string. At most 80 entries; the oldest are removed first.
 *
 * Never handled by this worker (they go straight to the network): non-GET
 * requests, Range requests, same-origin /api/, /authorize, /token, /register,
 * /.well-known/ paths, any URL with a "logout" search param, *.supabase.co,
 * and every other cross-origin host.
 *
 * Any cache failure falls back to fetch(event.request).
 *
 * Kill switch: to remove the worker, ship a sw.js whose install calls
 * self.skipWaiting() and whose activate deletes every cache and calls
 * self.registration.unregister(). sw.js is served with Cache-Control: no-cache
 * (see vercel.json), so browsers pick up the replacement on the next visit.
 */

const VERSION = 'mrc-v2';
const PAGES = `${VERSION}-pages`;
const ASSETS = `${VERSION}-assets`;
const CONTENT = `${VERSION}-content`;
const COVERS = `${VERSION}-covers`;

const PRECACHE_URLS = ['/', '/app', '/docs'];
const NAV_TIMEOUT_MS = 4000;
const CONTENT_TIMEOUT_MS = 6000;
const COVER_LIMIT = 80;

const STATIC_RE = /\.(css|js|mjs|svg|png|jpg|jpeg|gif|webp|avif|ico|woff|woff2|ttf)$/i;
const PASS_PREFIXES = ['/api/', '/download/', '/authorize', '/token', '/register', '/.well-known/'];
const CDN_HOSTS = new Set(['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'raw.githubusercontent.com']);
const SUPABASE_RE = /(^|\.)supabase\.co$/i;
const NEVER_STORE_PAGES = new Set(['/admin', '/admin.html']);

const TIMED_OUT = {};

// ---------- lifecycle ----------

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil((async () => {
    const cache = await caches.open(PAGES);
    await Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(url)));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(
      names.filter((name) => !name.startsWith(VERSION)).map((name) => caches.delete(name))
    );
    if (self.registration.navigationPreload) {
      try { await self.registration.navigationPreload.enable(); } catch (err) { /* not supported */ }
    }
    await self.clients.claim();
  })());
});

// ---------- routing ----------

function classify(req, url) {
  if (req.method !== 'GET') return null;
  if (req.headers.has('Range')) return null;
  if (url.searchParams.has('logout')) return null;

  if (url.origin === self.location.origin) {
    if (PASS_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return null;
    if (req.mode === 'navigate') return 'navigate';
    if (url.pathname === '/manifest.webmanifest') return 'fresh';
    if (STATIC_RE.test(url.pathname) && url.pathname !== '/sw.js') {
      // JS/CSS must match the fresh HTML (the ?v= numbers are not always
      // bumped), so they go network-first; images and fonts can come from cache.
      if (/\.(css|js|mjs)$/i.test(url.pathname)) return 'fresh';
      return 'static';
    }
    return null;
  }

  if (SUPABASE_RE.test(url.hostname)) return null;
  if (!CDN_HOSTS.has(url.hostname)) return null;

  if (url.hostname === 'cdnjs.cloudflare.com') return 'lib';
  if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.startsWith('/npm/')) {
    return /@\d/.test(url.pathname) ? 'lib' : null;
  }

  const isModuleHost = url.hostname === 'raw.githubusercontent.com' ||
    (url.hostname === 'cdn.jsdelivr.net' && url.pathname.startsWith('/gh/'));
  if (!isModuleHost) return null;
  if (url.pathname.includes('/cover/')) return 'cover';
  if (url.pathname.includes('/content/')) return 'content';
  return null;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  let url;
  try { url = new URL(req.url); } catch (err) { return; }
  const kind = classify(req, url);
  if (!kind) return; // no respondWith: the browser handles it
  event.respondWith(handle(event, kind, req, url));
});

async function handle(event, kind, req, url) {
  try {
    switch (kind) {
      case 'navigate': return await handleNavigation(event, req, url);
      case 'static': return await staleWhileRevalidate(event, req);
      case 'fresh': return await handleFresh(event, req);
      case 'lib': return await cacheFirst(event, req, ASSETS, req.url, isOkOrOpaque);
      case 'content': return await handleContent(event, req, url);
      case 'cover': return await cacheFirst(event, req, COVERS, pathKey(url), isOkOrOpaque, COVER_LIMIT);
    }
  } catch (err) {
    // A cache problem must never leave the request unanswered.
  }
  return fetch(req);
}

// ---------- strategies ----------

function pathKey(url) {
  return url.origin + url.pathname;
}

function isOkOrOpaque(res) {
  return res.ok || res.type === 'opaque';
}

function isCacheablePage(res) {
  return res.ok && !res.redirected && res.type === 'basic';
}

function keepAlive(event, promise) {
  try { event.waitUntil(promise); } catch (err) { /* event already finished */ }
}

function withTimeout(promise, ms) {
  let timer;
  const limit = new Promise((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

// Waits up to timeoutMs for the network. Falls back to the first cached key
// that matches, else to the network outcome (which may be a rejection).
async function networkFirst(stored, cache, keys, timeoutMs) {
  let winner = null;
  try {
    winner = await withTimeout(stored, timeoutMs);
  } catch (err) {
    winner = null;
  }
  if (winner && winner !== TIMED_OUT) return winner;
  for (const key of keys) {
    const cached = await cache.match(key);
    if (cached) return cached;
  }
  return stored;
}

async function handleNavigation(event, req, url) {
  const cache = await caches.open(PAGES);
  const key = pathKey(url);
  const storable = !NEVER_STORE_PAGES.has(url.pathname);

  const network = Promise.resolve(event.preloadResponse).then(
    (preloaded) => preloaded || fetch(req),
    () => fetch(req)
  );
  const stored = network.then((res) => {
    if (storable && isCacheablePage(res)) {
      cache.put(key, res.clone()).catch(() => {});
    }
    return res;
  });
  keepAlive(event, stored.catch(() => {}));

  return networkFirst(stored, cache, [key, pathKey(new URL('/', url))], NAV_TIMEOUT_MS);
}

async function handleContent(event, req, url) {
  const cache = await caches.open(CONTENT);
  const key = pathKey(url);
  const stored = fetch(req).then((res) => {
    if (res.ok) cache.put(key, res.clone()).catch(() => {});
    return res;
  });
  keepAlive(event, stored.catch(() => {}));
  return networkFirst(stored, cache, [key], CONTENT_TIMEOUT_MS);
}

async function handleFresh(event, req) {
  const cache = await caches.open(ASSETS);
  const stored = fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
    return res;
  });
  keepAlive(event, stored.catch(() => {}));
  return networkFirst(stored, cache, [req], NAV_TIMEOUT_MS);
}

async function staleWhileRevalidate(event, req) {
  const cache = await caches.open(ASSETS);
  const cached = await cache.match(req);
  const network = fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
    return res;
  });
  if (cached) {
    keepAlive(event, network.catch(() => {}));
    return cached;
  }
  return network;
}

async function cacheFirst(event, req, cacheName, key, cacheable, limit) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(key);
  if (cached) return cached;

  const res = await fetch(req);
  if (cacheable(res)) {
    const store = (async () => {
      await cache.delete(key);
      await cache.put(key, res.clone());
      if (limit) await trimCache(cache, limit);
    })().catch(() => {});
    keepAlive(event, store);
  }
  return res;
}

async function trimCache(cache, max) {
  const keys = await cache.keys(); // oldest first
  const excess = keys.length - max;
  for (let i = 0; i < excess; i++) {
    await cache.delete(keys[i]);
  }
}

// ---------- push & notification events ----------

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Content updated',
    body: 'New or updated modules are ready in Mr. Capsules.',
    url: '/app',
    tag: 'mrc-content-update'
  };
  if (event.data) {
    try {
      const data = event.data.json();
      if (data && typeof data === 'object') {
        if (typeof data.title === 'string' && data.title.trim()) payload.title = data.title.trim();
        if (typeof data.body === 'string' && data.body.trim()) payload.body = data.body.trim();
        if (typeof data.url === 'string' && data.url.startsWith('/')) payload.url = data.url;
        if (typeof data.tag === 'string' && data.tag.trim()) payload.tag = data.tag.trim();
      }
    } catch (err) {
      const text = event.data.text();
      if (text && text.trim()) payload.body = text.trim();
    }
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/assets/icons/icon-192.png',
      badge: '/assets/icons/icon-192.png',
      tag: payload.tag,
      renotify: true,
      data: { url: payload.url }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = (event.notification.data && event.notification.data.url) || '/app';
  const targetUrl = typeof rawUrl === 'string' && rawUrl.startsWith('/') ? rawUrl : '/app';

  event.waitUntil((async () => {
    const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windowClients) {
      try {
        const u = new URL(client.url);
        if (u.origin === self.location.origin) {
          await client.focus();
          client.postMessage({ type: 'MRC_CONTENT_UPDATED', url: targetUrl });
          return;
        }
      } catch (err) {}
    }
    if (self.clients.openWindow) {
      await self.clients.openWindow(targetUrl);
    }
  })());
});
