const CACHE = `sticky-__VERSION__`;
const ASSETS = __ASSETS__;
self.addEventListener("install", (event) =>
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS))),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);
self.addEventListener("message", (event) => {
  if (event.data === "activate") self.skipWaiting();
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    url.origin !== self.location.origin ||
    event.request.headers.has("Authorization")
  )
    return;
  const base = new URL("./", self.location.href);
  const relative = url.pathname.slice(base.pathname.length);
  if (
    !url.pathname.startsWith(base.pathname) ||
    (!ASSETS.includes(relative) && url.pathname !== base.pathname)
  )
    return;
  event.respondWith(
    caches
      .open(CACHE)
      .then(
        async (cache) =>
          (await cache.match(
            url.pathname === base.pathname
              ? new URL("index.html", base)
              : event.request,
          )) || fetch(event.request),
      ),
  );
});
