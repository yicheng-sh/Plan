/* CipherChat Zero-Knowledge Service Worker (RFC 8030 0-Byte Wakeup) */
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  // Server sends strictly 0-byte payload (zero sender/preview/length metadata).
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windowClients) => {
        let hasFocusedVisibleClient = false;
        for (const client of windowClients) {
          client.postMessage({ type: 'CIPHERCHAT_PUSH_WAKEUP', ts: Date.now() });
          if (client.focused && client.visibilityState === 'visible') {
            hasFocusedVisibleClient = true;
          }
        }
        if (hasFocusedVisibleClient) {
          return undefined;
        }
        const isZh =
          typeof navigator !== 'undefined' &&
          typeof navigator.language === 'string' &&
          navigator.language.toLowerCase().startsWith('zh');
        const body = isZh
          ? '收到新的端对端加密消息，点击打开并在本机解密查看'
          : 'New end-to-end encrypted message — tap to open and decrypt locally';
        return self.registration.showNotification('CipherChat', {
          body,
          tag: 'cipherchat-zk-wakeup',
          renotify: true,
          data: { url: '/' }
        });
      })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          if ('focus' in client) {
            client.postMessage({ type: 'CIPHERCHAT_PUSH_CLICK', ts: Date.now() });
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
