/**
 * Static UI files served from public/ (and embedded in the standalone exe).
 * Keys are request paths, values are file paths relative to public/.
 */
export const PUBLIC_ASSETS = {
  '/': 'index.html',
  '/offline.html': 'offline.html',
  '/styles.css': 'styles.css',
  '/app.js': 'app.js',
  '/qr.js': 'qr.js',
  '/sw.js': 'sw.js',
  '/manifest.webmanifest': 'manifest.webmanifest',
  '/fonts/Vazirmatn-wght.woff2': 'fonts/Vazirmatn-wght.woff2',
  '/icons/icon-192.png': 'icons/icon-192.png',
  '/icons/icon-512.png': 'icons/icon-512.png',
  '/icons/icon-maskable-512.png': 'icons/icon-maskable-512.png',
};

export const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};
