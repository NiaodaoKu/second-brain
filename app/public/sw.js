// 只快取 App 外殼（D：不做離線資料）。頁面一律先走網路，失敗才用快取。
const CACHE = 'second-brain-shell-v4';

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(['/', '/manifest.webmanifest'])));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  if (new URL(request.url).pathname.startsWith('/api/') || new URL(request.url).pathname === '/version.json') return;

  if (request.mode === 'navigate') {
    if (new URL(request.url).pathname !== '/') return;
    const fetchAndCache = async () => {
      try {
        const res = await fetch(request);
        if (res.ok && !res.redirected && (res.headers.get('Content-Type') || '').includes('text/html')) {
          const cache = await caches.open(CACHE);
          await cache.put('/', res.clone());
        }
        return res;
      } catch (err) {
        console.error(err);
        throw err;
      }
    };
    event.respondWith(
      caches.match('/').then(hit => {
        if (hit) {
          event.waitUntil?.(fetchAndCache().catch(err => console.error(err)));
          return hit;
        }
        return fetchAndCache();
      })
    );
    return;
  }
  // 建置後的檔名含雜湊，可以安全地快取優先
  event.respondWith(
    caches.match(request).then(hit => hit || fetch(request).then(res => {
      if (res.ok) caches.open(CACHE).then(cache => cache.put(request, res.clone()));
      return res;
    }))
  );
});
self.addEventListener('push', event => {
  let message;
  try { message = event.data?.json(); } catch { return; }
  if (!message || typeof message.title !== 'string' || typeof message.body !== 'string') return;
  event.waitUntil(self.registration.showNotification(message.title, {
    body: message.body,
    tag: message.tag,
    data: { url: message.url },
    icon: '/icons/icon-192.png',
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    try {
      const target = new URL(event.notification.data?.url || '/#todo', self.location.origin);
      if (target.origin !== self.location.origin) return;
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const app = windows.find(client => new URL(client.url).origin === self.location.origin);
      if (app) {
        await app.focus();
        await app.navigate(target.href);
      } else {
        await self.clients.openWindow(target.href);
      }
    } catch (error) {
      console.error('開啟推播通知失敗:', error);
    }
  })());
});