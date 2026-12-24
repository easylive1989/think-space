import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";

/**
 * The trash (垃圾桶, docs/superpowers/specs/2026-12-03-trash-design.md): owner only, a visitor gets the same 401
 * whatever is there; a read-only token reads it alone (app.ts)
 */
export function trashRoutes({ services: { trash } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);

  routes.get("/", (c) => c.json(trash.list()));
  routes.get("/size", (c) => c.json(trash.size()));

  routes.post("/:id/restore", (c) => {
    const item = trash.restore(c.req.param("id"));
    return item ? c.json({ item }) : c.json({ error: "not_in_trash" }, 404);
  });

  routes.delete("/:id", (c) => (trash.purge(c.req.param("id")) ? c.json({ purged: 1 }) : c.json({ error: "not_in_trash" }, 404)));
  routes.delete("/", (c) => c.json({ purged: trash.empty() }));

  return routes;
}
