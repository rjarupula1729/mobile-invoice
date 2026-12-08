const CACHE = 'mobile-invoice-v1.19';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './js/core.js',
  './js/billing.js',
  './js/pdf.js',
  './js/sales.js',
  './js/inventory.js',
  './js/reports.js',
  './js/backup.js',
  './js/license.js',
  './js/verifier.js',
  './js/pnl.js',
  './js/scan.js',
  './js/init.js',
  './qrcode.js',
  './jsqr.min.js',
  './jspdf.umd.min.js',
  './manifest.json',
  './icon.svg',
  './keys.json',
  './tesseract.min.js',
  './tesseract-worker.min.js',
  './tesseract-core.wasm.js',
  './eng.traineddata.gz'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// network-first: always pick up app updates; fall back to cache when offline
self.addEventListener('fetch', (e) => {
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
