// Keeps the app itself available without internet; only the sound needs the
// local network. Pages come from the network first so updates arrive at once.
const CACHE = 'soundferry-app-1';
const FILES = ['./', 'app.css', 'app.js', 'audio-worklet.js', 'manifest.webmanifest', '../icon.svg', '../icon-192.png',
  '/assets/manrope-latin.woff2', '/assets/manrope-latin-ext.woff2'];

addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith('soundferry-app-') && k !== CACHE).map(k => caches.delete(k))))
  .then(() => clients.claim())));
addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await fetch(e.request, { signal: AbortSignal.timeout(4000) });
      if (fresh.ok) await cache.put(e.request, fresh.clone());
      return fresh;
    } catch {
      return await cache.match(e.request, { ignoreSearch: true }) || Response.error();
    }
  })());
});
