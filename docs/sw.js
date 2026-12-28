// Guarda os arquivos do app para abrir sem internet.
// Ao publicar uma versão nova, aumente o número abaixo.
const CACHE = 'contas-app-2.0.0-beta.1';
const FILES = ['./', 'index.html', 'styles.css', 'theme.js', 'finance-core.js', 'categories.js', 'projection.js', 'merge.js', 'schema.js', 'sync.js', 'app.js', 'views.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Rede primeiro (pega atualizações), cache se estiver offline.
self.addEventListener('fetch', (e) => {
  // só os arquivos do próprio app; a API do GitHub (sincronização) nunca passa pelo cache
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        if (res.ok) e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy)));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
