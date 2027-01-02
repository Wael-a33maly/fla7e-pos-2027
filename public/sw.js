/* A33maly Vanilla Service Worker (P6-1) */
const SW_VERSION = 'a33maly-sw-v1';
const STATIC_CACHE = `${SW_VERSION}-static`;
const API_CACHE = `${SW_VERSION}-api`;
const FONT_CACHE = `${SW_VERSION}-fonts`;

const PRECACHE_URLS = [
  '/',
  '/offline.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
];

const STATIC_PATH_RE = /^\/(_next\/static|assets|fonts|icons)\//;
const SWR_API_RE = /^\/api\/v1\/(products|categories|units|settings|customers)(\/|$|\?)/;

const DEEP_LINK_PREFIXES = [
  '/sales/invoice/',
  '/shifts/',
  '/reports/stock',
  '/notifications',
  '/purchases/',
];

function sanitizeDeepLink(raw) {
  if (typeof raw !== 'string') return '/?tab=notifications';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return '/?tab=notifications';
  if (trimmed.startsWith('//')) return '/?tab=notifications';
  if (
    trimmed.startsWith('/?') ||
    DEEP_LINK_PREFIXES.some((prefix) => trimmed.startsWith(prefix))
  ) {
    return trimmed;
  }
  return '/?tab=notifications';
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then(async (cache) => {
        await Promise.allSettled(
          PRECACHE_URLS.map(async (url) => {
            try {
              const res = await fetch(url, { cache: 'reload' });
              if (res && res.ok) {
                await cache.put(url, res);
              }
            } catch {
              // ignore individual precache misses during offline install
            }
          })
        );
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('a33maly-sw-') && k !== STATIC_CACHE && k !== API_CACHE && k !== FONT_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
      .then(() =>
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
          clients.forEach((client) => {
            client.postMessage({ type: 'SW_ACTIVATED', version: SW_VERSION });
          });
        })
      )
  );
});

self.addEventListener('message', (event) => {
  if (!event.data || typeof event.data !== 'object') return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (event.data.type === 'CHECK_UPDATE') {
    self.registration.update().catch(() => {});
    return;
  }
  if (event.data.type === 'NOTIFY_UPDATE_AVAILABLE') {
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      clients.forEach((client) => {
        client.postMessage({ type: 'SW_UPDATE_AVAILABLE', message: 'تحديث متاح' });
      });
    });
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.url.startsWith('chrome-extension:')) return;

  const url = new URL(req.url);
  if (
    req.method === 'GET' &&
    (url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com')
  ) {
    event.respondWith(
      caches.open(FONT_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (url.origin === 'https://fonts.gstatic.com' && cached) {
          return cached;
        }
        const net = fetch(req)
          .then((res) => {
            if (res && (res.ok || res.type === 'opaque')) {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => cached || Response.error());
        return cached || net;
      })
    );
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Network-Only for all mutations and SSE/stream/ping endpoints
  if (
    req.method !== 'GET' ||
    url.pathname.startsWith('/api/v1/events') ||
    url.pathname.startsWith('/api/v1/dashboard/stream') ||
    url.pathname === '/api/v1/ping'
  ) {
    return;
  }

  // Stale-While-Revalidate for read-only catalog/reference APIs
  if (SWR_API_RE.test(url.pathname)) {
    event.respondWith(
      caches.open(API_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const networkPromise = fetch(req)
          .then((res) => {
            if (res && res.ok && res.status === 200) {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => cached);
        return cached || networkPromise;
      })
    );
    return;
  }

  // Cache-First for hashed build assets, fonts, icons
  if (STATIC_PATH_RE.test(url.pathname) || /\.(png|svg|ico|woff2?|css|js)$/i.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok && res.status === 200) {
            const copy = res.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
    return;
  }

  // Network-First with /offline.html fallback for HTML navigations
  const accept = req.headers.get('accept') || '';
  if (req.mode === 'navigate' || accept.includes('text/html')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok && res.status === 200) {
            const copy = res.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cachedPage = await caches.match(req);
          if (cachedPage) return cachedPage;
          const cachedHome = await caches.match('/');
          if (cachedHome) return cachedHome;
          return (await caches.match('/offline.html')) || Response.error();
        })
    );
  }
});

// === Push Notification Handler ===
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: 'تنبيه جديد من A33maly', body: event.data ? event.data.text() : '' };
  }

  const title = typeof payload.title === 'string' && payload.title.trim() ? payload.title : 'تنبيه من A33maly';
  const body = typeof payload.body === 'string' ? payload.body : '';
  const deepLink = sanitizeDeepLink(payload.deepLink || (payload.data && payload.data.deepLink));

  const options = {
    body,
    icon: payload.icon || '/pwa-192x192.png',
    badge: payload.badge || '/pwa-192x192.png',
    tag: payload.tag || payload.eventKey || 'a33maly-notification',
    dir: 'rtl',
    lang: 'ar',
    vibrate: [200, 100, 200],
    data: { deepLink },
    actions: [
      { action: 'open', title: 'فتح' },
      { action: 'dismiss', title: 'تجاهل' },
    ],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;

  const targetUrl = sanitizeDeepLink(event.notification.data && event.notification.data.deepLink);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client && client.url.startsWith(self.location.origin)) {
          client.postMessage({ type: 'NOTIFICATION_CLICK', deepLink: targetUrl });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      clients.forEach((client) => {
        client.postMessage({
          type: 'PUSH_SUBSCRIPTION_CHANGED',
          oldEndpoint: event.oldSubscription ? event.oldSubscription.endpoint : null,
        });
      });
    })
  );
});

// === Background Sync: Flush IndexedDB syncQueue ===
async function readPendingSyncQueueFromIndexedDb() {
  return new Promise((resolve) => {
    try {
      const openReq = indexedDB.open('mizan_pos_offline_db');
      openReq.onerror = () => resolve([]);
      openReq.onsuccess = () => {
        const db = openReq.result;
        if (!db.objectStoreNames.contains('syncQueue')) {
          db.close();
          resolve([]);
          return;
        }
        try {
          const tx = db.transaction('syncQueue', 'readonly');
          const store = tx.objectStore('syncQueue');
          const getAllReq = store.getAll();
          getAllReq.onerror = () => {
            db.close();
            resolve([]);
          };
          getAllReq.onsuccess = () => {
            const rows = Array.isArray(getAllReq.result) ? getAllReq.result : [];
            db.close();
            resolve(rows.filter((r) => r.status === 'pending' || r.status === 'failed'));
          };
        } catch {
          db.close();
          resolve([]);
        }
      };
    } catch {
      resolve([]);
    }
  });
}

async function flushQueue() {
  const pending = await readPendingSyncQueueFromIndexedDb();
  if (!pending.length) return;

  // Notify open clients to run authenticated sync using their active in-memory session
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (clients.length > 0) {
    clients.forEach((client) => {
      client.postMessage({ type: 'BACKGROUND_SYNC_FLUSH', count: pending.length });
    });
    return;
  }

  // Fallback notice when no active client tab is open (credentials stay scoped per user session)
  await self.registration.showNotification('A33maly — عمليات بانتظار المزامنة', {
    body: `توجد ${pending.length} عملية غير مُزامنة. افتح التطبيق لإتمام الإرسال للخادم.`,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: 'a33maly-bg-sync',
    dir: 'rtl',
    lang: 'ar',
    data: { deepLink: '/?tab=pos' },
  });
}

self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-state-patch') {
    event.waitUntil(flushQueue());
  }
});
