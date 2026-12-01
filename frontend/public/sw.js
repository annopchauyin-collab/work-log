const CACHE_NAME = 'worklog-hub-v3';
const STATIC_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { notification: { title: 'Worklog Hub', body: event.data.text() } };
  }

  const title = payload.notification?.title || payload.data?.title || 'Worklog Hub';
  const body = payload.notification?.body || payload.data?.body || '';
  const targetUrl = payload.data?.url || payload.fcmOptions?.link || './';

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body,
        icon: './icons/icon-192.png',
        badge: './icons/favicon-32.png',
        tag: payload.data?.notification_id ? `worklog-${payload.data.notification_id}` : undefined,
        data: { ...(payload.data || {}), url: targetUrl },
      }),
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
        for (const client of clientList) {
          client.postMessage({
            type: 'FCM_PUSH_RECEIVED',
            notificationId: payload.data?.notification_id || null,
          });
        }
      }),
    ])
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = event.notification.data?.url || './';
  const notificationId = event.notification.data?.notification_id || null;
  const targetUrl = new URL(rawUrl, self.registration.scope).href;
  const ua = self.navigator?.userAgent || '';
  const isMobile = /iPad|iPhone|iPod|Android/i.test(ua);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          if (!isMobile) {
            client.postMessage({
              type: 'OPEN_NOTIFICATION',
              notificationId,
            });
            return client.focus();
          }
          client.focus();
          if ('navigate' in client) {
            return client.navigate(targetUrl);
          }
          return client;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/')) return;

  // Navigation requests: network-first with fallback to cached shell
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Static assets: cache-first, then network
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return res;
        })
    )
  );
});
