// Retire the legacy worker without touching caches belonging to other apps.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith('soundferry-app-')) await caches.delete(key);
  await self.registration.unregister();
})()));
