import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { CONTENT_SECURITY_POLICY, REFERRER_POLICY } from "@think/shared";

/**
 * The web build in production: hashed assets cached for good, every other page answered with index.html,
 * which is never cached so a deploy reaches open browsers on their next navigation.
 */
export function staticRoutes(dir: string): Hono {
  const routes = new Hono();
  const index = readFileSync(join(dir, "index.html"), "utf8");

  routes.use("/assets/*", async (c, next) => {
    await next();
    if (c.res.status === 200) c.header("Cache-Control", "public, max-age=31536000, immutable");
  });
  routes.get("/assets/*", serveStatic({ root: dir }));
  // a missing asset is a stale tab asking for an older build: html here would be run as javascript
  routes.get("/assets/*", (c) => c.text("not found", 404));

  // the site has no Service Worker: this one lets go of the trial's (try.thinkspace.page), should it ever be served here
  const sw = join(dir, "sw.js");
  const unregister = existsSync(sw) ? readFileSync(sw, "utf8") : undefined;
  if (unregister !== undefined) routes.get("/sw.js", (c) => c.body(unregister, 200, {
    "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff",
  }));

  routes.get("*", (c) => {
    if (c.req.path.startsWith("/api/")) return c.notFound();
    // app routes never end in a file name (ids have no dots): favicon.ico, robots.txt and the like are simply absent
    if (c.req.path.split("/").at(-1)!.includes(".")) return c.text("not found", 404);
    c.header("Cache-Control", "no-cache");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", REFERRER_POLICY);
    c.header("Content-Security-Policy", CONTENT_SECURITY_POLICY);
    return c.html(index);
  });
  return routes;
}
