// The site's Service Worker (docs/adr/0140-offline-shell.md): with no network, the site itself still opens, and says
// so. It keeps the site's own code alone: never an answer of /api/*, so nothing of the owner's, and who is signed in
// is the server's to say as before. vite-service-worker.ts fills in SHELL at each build.
const SHELL = __SHELL__;
const PREFIX = "think-shell-";
const CACHE = PREFIX + SHELL.build;
const FILES = new Set(SHELL.files);

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    // The API never comes through here, by a rule the browser keeps itself. Leaving it alone in the fetch listener is
    // not enough: what a page saves as it goes away (keepalive) is then lost, since the page is gone before the worker
    // has said so. A browser without such rules (Safari before 27, Chrome before 123) gets no worker: it does not open
    // offline, and loses nothing.
    if (!event.addRoutes) throw new Error("no static routes in this browser");
    await event.addRoutes([{ condition: { urlPattern: new URLPattern({ pathname: "/api/*" }) }, source: "network" }]);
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
  // (no navigation preload: it asks for the server's own addresses too, and what is left to the browser below is then
  // asked for twice, which uses up the one-time codes of signing in with Google)
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
  })());
});

/** the server's own addresses, which a browser may open too (a download, signing in with Google): never the site's page */
const SERVERS = /^\/(api|mcp|\.well-known)(\/|$)/;

/** what is kept for an address, if it can be read at all */
const kept = async (path) => {
  try { return await (await caches.open(CACHE)).match(path); } catch { return undefined; }
};

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    // (a frame that cannot be reached is the page around it's to deal with)
    if (request.destination !== "document" || SERVERS.test(url.pathname)) return;
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch (err) {
        const page = await kept("/");
        if (page) return page;
        throw err;
      }
    })());
  } else if (FILES.has(url.pathname)) {
    // named by their content, so what is kept is what the server would send
    event.respondWith(kept(url.pathname).then((file) => file ?? fetch(request)));
  }
});
