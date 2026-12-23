// Prima la rete, così gli aggiornamenti arrivano subito; senza rete si usa l'ultima copia
const C = 'traduttore-1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || (u.origin !== location.origin && !/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname))) return;
  const pesante = /\/(ocr|lib)\//.test(u.pathname) || u.hostname === 'fonts.gstatic.com';
  e.respondWith((async () => {
    const c = await caches.open(C), h = await c.match(e.request); if (h && pesante) return h;
    try { const r = await fetch(e.request, pesante || u.origin !== location.origin ? {} : { cache: 'no-cache' }); if (r.ok) c.put(e.request, r.clone()); return r; } catch (x) { if (h) return h; throw x; }
  })());
});
