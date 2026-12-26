/* MiFU · funciona sin conexión
   · Página y datos: primero la red; si no hay, lo último guardado.
   · Scripts y estilos: también la red primero (así nunca mezcla versiones), con 4 s de espera máxima.
   · Iconos, logos, fuentes y escudos: lo guardado al instante y se actualiza por detrás.
   · ESPN en directo, Plex y ntfy no pasan por aquí. */
const V = 'mifu-2.1';
const SHELL = ['./', 'assets/app.js', 'assets/fondo.js', 'assets/cristal.js', 'assets/colores.js', 'assets/plex.js', 'assets/styles.css', 'assets/icon.svg', 'assets/icon-180.png', 'manifest.webmanifest', 'data/matches.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('mifu-') && k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const sameOrigin = (u) => u.origin === self.location.origin;
const isData = (u) => sameOrigin(u) && /\/data\/[^/]+\.json$/.test(u.pathname);
const isCode = (u) => sameOrigin(u) && /\.(js|css|webmanifest)$|\/$/.test(u.pathname);
const isStatic = (u) => (sameOrigin(u) && !isData(u) && !isCode(u))
  || /(^|\.)fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)
  || (u.hostname === 'a.espncdn.com');

// guarda sin la parte ?t=… para que siempre se encuentre
const keyOf = (req) => { const u = new URL(req.url); if (sameOrigin(u)) u.search = ''; return u.href; };

async function networkFirst(req, { stamp = false, wait = 4000 } = {}) {
  const c = await caches.open(V);
  const net = fetch(req).then((r) => { if (r.ok) c.put(keyOf(req), r.clone()); return r; });
  net.catch(() => {});
  try {
    // con mala cobertura no espera eternamente: pasado el plazo, si hay copia, usa la copia
    const slow = new Promise((res, rej) => setTimeout(() => c.match(keyOf(req)).then((h) => (h ? rej(new Error('lento')) : net.then(res, rej))), wait));
    return await Promise.race([net, slow]);
  } catch (err) {
    const hit = await c.match(keyOf(req));
    if (!hit) throw err;
    if (!stamp) return hit;
    // avisa a la app de que son datos guardados
    const h = new Headers(hit.headers); h.set('X-MiFU-Offline', '1');
    return new Response(await hit.blob(), { status: 200, headers: h });
  }
}
async function staleWhileRevalidate(req, ev) {
  const c = await caches.open(V);
  const hit = await c.match(keyOf(req));
  const net = fetch(req).then((r) => { if (r.ok || r.type === 'opaque') c.put(keyOf(req), r.clone()); return r; }).catch(() => null);
  if (hit) { ev.waitUntil(net); return hit; }
  return (await net) || Response.error();
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (req.mode === 'navigate') { e.respondWith(networkFirst(req).catch(() => caches.match(new URL('./', self.location).href))); return; }
  if (isData(u)) { e.respondWith(networkFirst(req, { stamp: true })); return; }
  if (isCode(u)) { e.respondWith(networkFirst(req)); return; }
  if (isStatic(u)) { e.respondWith(staleWhileRevalidate(req, e)); }
});
