// 打卡之王｜離線外殼快取（資料一律走網路）
const CACHE = 'dkw-shell-v14';
const SHELL = ['./', './index.html', './style.css', './app.js', './art.js', './vendor/supabase.js', './vendor/leaflet/leaflet.esm.js', './vendor/leaflet/leaflet.css', './play.js', './icon.svg', './art/scene-welcome.webp', './art/scene-aihe.webp', './art/scene-sizihwan.webp', './art/cat-orange.webp', './art/cat-calico.webp', './art/cat-tux.webp', './art/cat-grey.webp', './manifest.webmanifest'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
