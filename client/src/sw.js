const CACHE = `sticky-__VERSION__`;
const ASSETS = __ASSETS__;
const HASHES = __HASHES__;
// URL alone is not enough: a captive portal can answer at the same URL.
// A marker string is not enough either: anyone who has seen the app can
// copy it into a fake page. So every asset must hash exactly to the
// digest the build computed from the file it just wrote (see build.mjs).
const verify = async (response, asset) => {
  if (!response.ok) return false;
  if (new URL(response.url).pathname !== new URL(asset, self.location).pathname)
    return false;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new Uint8Array(await response.clone().arrayBuffer()),
  );
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return hex === HASHES[asset];
};
self.addEventListener("install", (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Per-asset, not addAll: one dead/portal request must not discard the
      // whole cache, and a portal's 200 HTML must not be cached as an asset.
      for (const asset of ASSETS) {
        try {
          // AbortSignal.timeout: a Wi-Fi that connects but never answers
          // must not hang the install for minutes.
          const response = await fetch(asset, {
            signal: AbortSignal.timeout(10000),
          });
          if (!(await verify(response, asset))) continue;
          await cache.put(asset, response);
        } catch {}
      }
      if (!(await cache.match("index.html")))
        throw Error("Failed to cache index.html");
      // ponytail: partial cache is acceptable; the fetch handler serves
      // whatever is cached and 504s the rest. A fully offline install
      // still needs at least index.html to be useful.
    })(),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith("sticky-") && name !== CACHE)
          await caches.delete(name);
      await self.clients.claim();
    })(),
  ),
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
    (async () => {
      const cache = await caches.open(CACHE);
      const key =
        url.pathname === base.pathname
          ? new URL("index.html", base)
          : event.request;
      const cached = await cache.match(key);
      if (cached) return cached;
      try {
        const response = await fetch(event.request, {
          signal: AbortSignal.timeout(10000),
        });
        if (!(await verify(response, relative || "index.html")))
          throw Error("Unexpected response");
        cache.put(key, response.clone());
        return response;
      } catch {
        if (event.request.mode === "navigate") {
          const index = await cache.match(new URL("index.html", base));
          if (index) return index;
        }
        return new Response("Offline", { status: 504 });
      }
    })(),
  );
});
