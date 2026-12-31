// The site's Service Worker (docs/adr/0140-offline-shell.md): with no network, the site itself still opens, and says
// so. It keeps the site's own code alone: never an answer of /api/*, so nothing of the owner's, and who is signed in
// is the server's to say as before. vite-service-worker.ts fills in SHELL at each build.
const SHELL = __SHELL__;
const PREFIX = "think-shell-";
const CACHE = PREFIX + SHELL.build;
const FILES = new Set(SHELL.files);

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    // all of one build or nothing: a deploy in between leaves the page and its files of two builds, and the browser
    // tries again at a later visit, with the worker it had until then
    const page = await fetch("/", { cache: "no-store" });
    const html = page.ok ? await page.clone().text() : "";
    if (!html.includes(SHELL.entry)) throw new Error("the page is not of this build");
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.files);
    await cache.put("/", page);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
    // the page is asked for while this worker is still starting, so opening the site does not wait for it
    await self.registration.navigationPreload?.enable();
  })());
});

/** the server's own addresses, which a browser may open too (a download, signing in with Google): never the site's page */
const SERVERS = /^\/(api|mcp|\.well-known)(\/|$)/;

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    // (a frame that cannot be reached is the page around it's to deal with)
    if (request.destination !== "document" || SERVERS.test(url.pathname)) return;
    event.respondWith((async () => {
      try {
        return (await event.preloadResponse) ?? (await fetch(request));
      } catch (err) {
        const kept = await (await caches.open(CACHE)).match("/");
        if (kept) return kept;
        throw err;
      }
    })());
  } else if (FILES.has(url.pathname)) {
    // named by their content, so what is kept is what the server would send
    event.respondWith((async () => (await (await caches.open(CACHE)).match(url.pathname)) ?? fetch(request))());
  }
});
