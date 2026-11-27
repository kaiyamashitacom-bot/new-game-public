/* global self, URL */
// 嵐の環の service worker (Q9 ブラウザ通知)。サーバーの Web Push を受けて通知を出し、押されたらゲームの画面を開く。
// 届く中身 (JSON、app/server PROTOCOL 22 章): { title: '嵐の環', body, kind, tick }。kind = attacked・proposal・notice・test
// 画面の読み込み (キャッシュ) はしない (つねにサーバーの新しい版を開く)
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d;
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { body: e.data ? e.data.text() : '' };
  }
  const title = d.title || '嵐の環';
  e.waitUntil(
    self.registration.showNotification(title, {
      body: d.body || '',
      tag: d.tag || d.kind || 'kai',
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      data: { url: d.url || './' },
    }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) if (c.url.startsWith(self.registration.scope) && 'focus' in c) return c.focus();
      return self.clients.openWindow(url);
    }),
  );
});
