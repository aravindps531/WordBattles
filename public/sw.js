// Service worker: keeps the app working offline (offline chess, Go and Word Battles) and shows
// "your turn" notifications.
//
// The build replaces the next line with the real file list and a version string,
// so a new deploy installs a fresh copy of the app for offline use.
self.__PRECACHE__ = { version: "dev", files: [] };

const CACHE = `swb-offline-${self.__PRECACHE__.version}`;
const SHELL = "/"; // the app page (the server redirects /index.html to /, and redirects can't be cached)

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Cache files one by one so a single failure doesn't stop the rest.
    await Promise.all([SHELL, ...self.__PRECACHE__.files].map((url) =>
      cache.add(new Request(url, { cache: "reload" })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith("swb-offline-") && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return; // live data is never cached

  // Pages: try the network first (fresh personal pages), fall back to the saved app when offline.
  if (req.mode === "navigate") {
    event.respondWith((async () => {
      try {
        return await fetch(req);
      } catch {
        const cache = await caches.open(CACHE);
        return (await cache.match(SHELL)) || Response.error();
      }
    })());
    return;
  }

  // App files, pieces, icons, the chess engine and the word list: use the saved copy, otherwise fetch and save it.
  if (/^\/(assets|engine|pieces|icons)\//.test(url.pathname) || url.pathname === "/manifest.webmanifest" || url.pathname === "/words-v1.txt") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    })());
  }
});

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: "Game Room", body: event.data?.text() }; }
  const title = data.title || "Game Room";
  event.waitUntil(Promise.all([
    self.registration.showNotification(title, {
      body: data.body || "",
      tag: data.tag,
      renotify: true,
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      data: { url: data.url || "/" },
    }),
    // Tell open pages to refresh immediately.
    self.clients.matchAll({ type: "window" }).then((cs) => cs.forEach((c) => c.postMessage({ type: "refresh" }))),
  ]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) {
      if (c.url === url && "focus" in c) return c.focus();
    }
    for (const c of all) {
      if ("navigate" in c) { await c.navigate(url); return c.focus(); }
    }
    return self.clients.openWindow(url);
  })());
});
