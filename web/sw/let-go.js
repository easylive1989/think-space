// Served as /sw.js in place of the site's own worker (site.js) to turn it off (docs/deploy.md「關掉 Service Worker」),
// and what takes the trial (try.thinkspace.page) down: a browser that has a worker checks for an update, gets this,
// drops what the site's kept, lets go, and reloads its pages.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith("think-shell-")) await caches.delete(name);
    await self.registration.unregister();
    for (const client of await self.clients.matchAll({ type: "window" })) client.navigate(client.url);
  })());
});
