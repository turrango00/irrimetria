/* Service Worker de Irrisur Telemetría.
   - Guarda los archivos de la app para que funcione sin conexión.
   - Una versión nueva queda en espera: se activa solo cuando el usuario toca
     "Actualizar ahora" en el inicio, así nunca interrumpe un trabajo en curso.
   - No toca IndexedDB: trabajos, borradores y fotos se conservan siempre.
   Al publicar cambios, subir el número de VERSION. */
const VERSION = '0.4.4-1';
const PREFIX = 'irrisur-tel-v'; // la versión de prueba usa 'irrisur-tel-prueba-'
const CACHE = PREFIX + VERSION;
const ASSETS = [
  './', './index.html', './styles.css', './config.js', './icons.js', './geo.js', './db.js', './app.js',
  './manifest.webmanifest', './fonts/manrope.woff2',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png', './icons/favicon.png'
];

self.addEventListener('install', e => {
  // cache: 'reload' evita reutilizar una copia vieja del navegador al armar la caché nueva
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))));
  // sin skipWaiting(): la versión nueva espera a que el usuario la acepte
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', e => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Apps Script y demás: siempre a la red
  if (/\/(prueba|panel)\//.test(url.pathname)) return; // la versión de prueba tiene su propio SW
  e.respondWith(
    caches.open(CACHE).then(c => c.match(req, { ignoreSearch: true })).then(hit => hit || fetch(req).then(res => {
      if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))
  );
});
