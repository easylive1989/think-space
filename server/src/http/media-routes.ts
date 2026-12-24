import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";

/**
 * An uploaded image or video itself (docs/superpowers/specs/2026-12-19-unused-images-design.md): whether anything but
 * an article's old versions uses it, and 永久刪除 from 版本歷史. Owner only, a visitor gets the same 401 whatever is
 * there; a read-only token reads alone (app.ts)
 */
export function mediaRoutes({ services: { unusedFiles } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);

  routes.get("/:id", (c) => {
    const status = unusedFiles.status(c.req.param("id"));
    return status ? c.json(status) : c.json({ error: "not_found" }, 404);
  });

  routes.delete("/:id", (c) => {
    const result = unusedFiles.remove(c.req.param("id"));
    if (result === "removed") return c.json({ removed: true });
    return result === "in_use" ? c.json({ error: "file_in_use" }, 409) : c.json({ error: "not_found" }, 404);
  });

  return routes;
}
