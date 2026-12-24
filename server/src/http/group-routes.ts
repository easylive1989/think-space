import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { groupBody, parseBody, smallBodyLimit } from "./validation";
import { viewerOf } from "../domain/viewer";

export function groupRoutes({ services: { groups } }: AppDeps) {
  const routes = new Hono<AppEnv>();

  // like the space list, the owner's alone
  routes.get("/", requireOwner, (c) => c.json(groups.list(viewerOf(c.get("owner")))));

  routes.post("/", requireOwner, smallBodyLimit, async (c) => {
    const body = await parseBody(c, groupBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    return c.json(groups.create(body.name), 201);
  });

  routes.patch("/:id", requireOwner, smallBodyLimit, async (c) => {
    const body = await parseBody(c, groupBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    const updated = groups.rename(c.req.param("id"), body.name);
    return updated ? c.json(updated) : c.json({ error: "not_found" }, 404);
  });

  routes.delete("/:id", requireOwner, (c) =>
    groups.delete(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "not_found" }, 404));

  return routes;
}
