// Sobrancelhas de Ouro — service worker do PWA
// Estratégia: network-first p/ HTML/JS/CSS (nunca trava versão velha),
// cache-first só p/ ícones/logo. Supabase e qualquer outra origem: sempre rede.
const CACHE = "sdo-pwa-v1";
const SHELL = [
  "./",
  "index.html",
  "styles.css",
  "app.js",
  "config.js",
  "manifest.webmanifest",
  "assets/logo-s.jpg",
  "assets/icons/icon-192.png",
  "assets/icons/icon-512.png",
  "assets/icons/icon-maskable-512.png",
  "assets/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Dados (Supabase) e qualquer outra origem: sempre da rede, sem cache.
  if (url.origin !== self.location.origin) return;

  const isStaticAsset = /\.(png|jpe?g|webp|svg|ico)$/i.test(url.pathname);
  if (isStaticAsset) {
    // Ícones/logo: cache-first (mudam raramente; versão nova = bump do CACHE).
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(req, copy));
        return res;
      }))
    );
    return;
  }
  // HTML/JS/CSS/manifest: network-first, cache só como fallback offline.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match("index.html")))
  );
});
