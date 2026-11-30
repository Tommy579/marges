/* Service Worker — Marges (Notifications & Rappels multi-appareils) */

function getScopeBase() {
  try {
    if (self.registration && self.registration.scope) {
      return new URL(self.registration.scope).pathname.replace(/\/+$/, '') || '';
    }
  } catch {}
  return '';
}

function sanitizeSameOriginUrl(rawUrl) {
  const base = getScopeBase();
  const fallback = `${self.location.origin}${base}/`;
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback;
  try {
    const parsed = new URL(trimmed, self.location.origin);
    if (parsed.origin !== self.location.origin) return fallback;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
    return parsed.href;
  } catch {
    return fallback;
  }
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawTarget = event.notification.data && event.notification.data.url;
  const targetUrl = sanitizeSameOriginUrl(rawTarget);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client && targetUrl) {
            return client.navigate(targetUrl).catch(() => client);
          }
          return client;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'MARGES_SHOW_NOTIFICATION') return;

  const base = getScopeBase();
  const title = data.title || 'Marges';
  const safeUrl = sanitizeSameOriginUrl(data.url);
  const options = {
    body: data.body || '',
    icon: sanitizeSameOriginUrl(data.icon || `${base}/icon-192.png`),
    badge: sanitizeSameOriginUrl(data.badge || `${base}/favicon-32x32.png`),
    tag: data.tag || 'marges-reminder-' + Date.now(),
    renotify: true,
    data: {
      url: safeUrl,
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});
