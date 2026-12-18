// Service worker propio: agrega COOP/COEP a las respuestas para habilitar SharedArrayBuffer
// en hostings estáticos que no permiten configurar cabeceras (p. ej. GitHub Pages).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
const SIN_CUERPO = new Set([101, 204, 205, 304]);       // estados que no admiten cuerpo en `new Response`
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.cache === 'only-if-cached' && r.mode !== 'same-origin') return;
  // Solo se tocan los archivos de este sitio. Las llamadas a otros orígenes (p. ej. la base de datos)
  // las resuelve el navegador directamente: no hace falta reescribirlas y hacerlo rompía respuestas 204.
  if (new URL(r.url).origin !== self.location.origin) return;
  // 'no-cache': siempre revalida con el servidor (respuesta 304 si no cambió), así no se sirven versiones viejas
  e.respondWith(fetch(new Request(r, { cache: 'no-cache' })).then((res) => {
    if (res.status === 0) return res;
    const h = new Headers(res.headers);
    h.set('Cross-Origin-Opener-Policy', 'same-origin');
    h.set('Cross-Origin-Embedder-Policy', 'require-corp');
    h.set('Cross-Origin-Resource-Policy', 'same-origin');
    return new Response(SIN_CUERPO.has(res.status) ? null : res.body, { status: res.status, statusText: res.statusText, headers: h });
  }).catch((err) => { console.error(err); return Response.error(); }));
});
