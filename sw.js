// Sobrancelhas de Ouro — service worker do PWA
// Estratégia: network-first p/ HTML/JS/CSS (nunca trava versão velha),
// cache-first só p/ ícones/logo. Supabase e qualquer outra origem: sempre rede.
// Assets versionados (?v=...) têm de bater com o index.html; a cada publicação
// que mexer em app.js/styles.css, suba a versão aqui, no index e no CACHE.
const CACHE = "sdo-pwa-v13";
const SHELL = [
  "./",
  "index.html",
  "styles.css?v=20270101-adm-separado",
  "app.js?v=20270101-adm-separado",
  "config.js",
  "adm.html",
  "manifest.webmanifest",
  "manifest-adm.webmanifest",
  "assets/logo-s.jpg",
  "assets/icons/icon-192.png",
  "assets/icons/icon-512.png",
  "assets/icons/icon-maskable-512.png",
  "assets/icons/apple-touch-icon.png",
  "assets/icons/icon-adm-192.png",
  "assets/icons/icon-adm-512.png",
  "assets/icons/icon-adm-maskable-512.png",
  "assets/icons/apple-touch-icon-adm.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      // "reload": precache sempre da rede, sem reaproveitar o HTTP cache
      // (GitHub Pages serve max-age=600 e prenderia a versão anterior).
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: "reload" }))))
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
  // HTML/JS/CSS/manifest: network-first revalidando ("no-cache" ignora o
  // max-age do GitHub Pages), cache só como fallback offline.
  event.respondWith(
    fetch(req, { cache: "no-cache" })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match(/adm\.html$/.test(url.pathname) ? "adm.html" : "index.html")))
  );
});
