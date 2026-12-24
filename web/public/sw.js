// The site has no Service Worker. This one is here should the 本機試用版's (try.thinkspace.page) ever be served on
// this host by mistake: a browser that took it checks for an update, gets this, lets go, and reloads its pages.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    await self.registration.unregister();
    for (const client of await self.clients.matchAll({ type: "window" })) client.navigate(client.url);
  })());
});
