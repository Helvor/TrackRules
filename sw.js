// Service worker : met l'application en cache pour l'utiliser hors ligne.
// Le build Pages remplace la version de développement par le SHA du commit.
const VERSION = "dev";

const PRECACHE = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "assets/css/style.css",
  "assets/js/app.js",
  "assets/js/ecriture.js",
  "assets/js/prefs.js",
  "assets/js/i18n.js",
  "assets/js/quiz.js",
  "assets/js/rules.js",
  "assets/js/store.js",
  "assets/js/util.js",
  "data/rules.json",
  "data/questions.json",
  "data/rules.en.json",
  "data/questions.en.json",
  "assets/fonts/big-shoulders-700.woff2",
  "assets/fonts/big-shoulders-800.woff2",
  "assets/fonts/atkinson-400.woff2",
  "assets/fonts/atkinson-400-italic.woff2",
  "assets/fonts/atkinson-700.woff2",
  "assets/icons/favicon.svg",
  "assets/icons/icon-192.png",
  "assets/icons/icon-512.png",
  "assets/icons/icon-maskable-512.png",
  "assets/icons/apple-touch-icon.png",
  "assets/figures/fig-2-1-track.png",
  "assets/figures/fig-2-2-zones-cibles.png",
  "assets/figures/fig-2-3-zones-blocage.png",
  "assets/figures/fig-4-1-1-zones-cibles.png",
  "assets/figures/fig-4-1-2-zones-blocage.png",
  "assets/figures/c2-2-positions.png",
  "assets/figures/c2-3-a.png",
  "assets/figures/c2-3-b.png",
  "assets/figures/c2-3-c.png",
  "assets/figures/en/track_dimensions.png",
  "assets/figures/en/target_zones.png",
  "assets/figures/en/blocking_zones.png",
  "assets/figures/en/c-gameplay-positions.png",
  "assets/figures/en/c-gameplay-pack-blocked-out.png",
  "assets/figures/en/c-gameplay-front-skates-forward.png",
  "assets/figures/en/c-gameplay-pack-stretch.png",
];

const PREFIX = "trackrules:" + self.registration.scope + ":";
const CACHE = PREFIX + VERSION;
const assets = new Set(PRECACHE.map((path) => new URL(path, self.registration.scope).href));
const shell = new URL("index.html", self.registration.scope).href;

self.addEventListener("install", (event) => {
  // Cache complet, sans remplacer la version active avant la fermeture de ses onglets.
  event.waitUntil(caches.open(CACHE).then((cache) =>
    cache.addAll(PRECACHE.map((path) => new Request(new URL(path, self.registration.scope), { cache: "reload" })) )));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (!url.href.startsWith(self.registration.scope)) return;
  url.search = "";
  url.hash = "";
  const canonical = url.href;
  if (request.mode === "navigate") {
    if (canonical !== self.registration.scope && canonical !== shell) return;
    event.respondWith(caches.open(CACHE).then(async (cache) => await cache.match(shell) || fetch(request)));
  } else if (assets.has(canonical)) {
    // Une seule version du shell et de ses modules. Les ressources inconnues
    // passent au réseau normalement, jamais au document HTML de secours.
    event.respondWith(caches.open(CACHE).then(async (cache) => await cache.match(canonical) || fetch(request)));
  }
});
