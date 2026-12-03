// Service worker de Poke Pal: la tienda abre rápido y sin señal muestra la última versión guardada.
// Nunca guarda /api (precios, stock y pedidos siempre se piden al servidor).
const VERSION = 'pp-v1';
const SHELL = ['/', '/nikkei.html', '/icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const isStatic = (p) => p.startsWith('/assets/') || p.startsWith('/img/') || p.startsWith('/icons/');
const skip = (u) =>
  u.origin !== self.location.origin ||
  u.pathname.startsWith('/api') ||
  u.pathname.startsWith('/admin') ||
  u.pathname.startsWith('/repartidor') ||
  // Servidor de desarrollo de Vite
  u.pathname.startsWith('/@') ||
  u.pathname.startsWith('/src/') ||
  u.pathname.startsWith('/node_modules/');

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (skip(url)) return;
  // Imágenes y archivos con nombre único: primero lo guardado
  if (isStatic(url.pathname)) {
    e.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) caches.open(VERSION).then((c) => c.put(req, res.clone()));
            return res;
          }),
      ),
    );
    return;
  }
  // Páginas: primero la red (para ver siempre lo último); sin señal, lo guardado
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(url.pathname === '/index.html' ? '/' : url.pathname, copy));
          }
          return res;
        })
        .catch(() => caches.match(url.pathname).then((hit) => hit || caches.match('/'))),
    );
  }
});

// Tocar el aviso "Tu pedido está listo" abre (o enfoca) la tienda
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => new URL(c.url).origin === self.location.origin);
      return open ? open.focus() : self.clients.openWindow('/');
    }),
  );
});
