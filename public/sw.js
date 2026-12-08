// Partab service worker: makes the dashboard installable and shows a friendly
// page when partab.exe is not running. API traffic is never cached.
const CACHE = 'partab-shell-v1';
const SHELL = [
  '/offline.html',
  '/styles.css',
  '/fonts/Vazirmatn-wght.woff2',
  '/icons/icon-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/d/')) return;

  if (req.mode === 'navigate') {
    // Network first: the live app when partab.exe runs, the offline page otherwise.
    event.respondWith(fetch(req).catch(() => caches.match('/offline.html')));
    return;
  }

  if (SHELL.includes(url.pathname)) {
    event.respondWith(fetch(req).catch(() => caches.match(req)));
  }
});
