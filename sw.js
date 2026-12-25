const CACHE = "brilliant-v10";
const SHELL = [
  "./", "index.html", "style.css", "app.js", "manifest.json",
  "lib/chess.js.min.js",
  "icons/icon-192.png", "icons/icon-512.png"
];
const DATA_CACHE = "brilliant-data-v1";

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE && k !== DATA_CACHE).map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;

  const p = url.pathname;

  // Network-first for shell files (so updates always reach the user)
  const isShell = p === "/" || p.endsWith(".html") || p.endsWith(".js") ||
                  p.endsWith(".css") || p.endsWith(".json") && p.includes("data/index") ||
                  p.includes("manifest");

  if (isShell) {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, clone));
          }
          return res;
        })
        .catch(() => caches.match(e.request).then((hit) => hit || caches.match("index.html")))
    );
    return;
  }

  // Cache-first for chunks/data/icons/pieces (immutable)
  e.respondWith(
    caches.match(e.request).then((hit) => {
      if (hit) return hit;
      return fetch(e.request).then((res) => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(DATA_CACHE).then((c) => c.put(e.request, clone));
        }
        return res;
      }).catch(() => caches.match("index.html"));
    })
  );
});
