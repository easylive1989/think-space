import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import type { AppDeps, AppEnv } from "./app";
import { DomainError } from "../domain/errors";
import { viewerOf } from "../domain/viewer";
import { createSpaceBody, parseBody, smallBodyLimit, updateSpaceBody } from "./validation";

export const requireOwner = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get("owner")) return c.json({ error: "unauthorized" }, 401);
  await next();
});

/**
 * the owner in a browser they signed in on (the session cookie), not an API token: for what changes how the account is
 * signed in to (Google, API tokens, 登出所有裝置), so a token leaked from a CLI cannot take the account
 * over. Anyone else gets the same 401 as a visitor
 */
export const requireSession = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get("owner") || !c.get("session")) return c.json({ error: "unauthorized" }, 401);
  await next();
});

export function spaceRoutes({ services: { spaces }, files }: AppDeps) {
  const routes = new Hono<AppEnv>();

  routes.get("/", requireOwner, (c) => c.json(spaces.list(viewerOf(c.get("owner")))));

  routes.post("/", requireOwner, smallBodyLimit, async (c) => {
    const body = await parseBody(c, createSpaceBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    return c.json(spaces.create(body.name, body.kind), 201);
  });

  routes.patch("/:id", requireOwner, smallBodyLimit, async (c) => {
    const body = await parseBody(c, updateSpaceBody);
    if (!body || (body.coverFileId && !files.meta(body.coverFileId))) return c.json({ error: "invalid_body" }, 400);
    let updated;
    try {
      updated = spaces.update(c.req.param("id"), body);
    } catch (err) {
      if (err instanceof DomainError && err.code === "group_not_found") return c.json({ error: "invalid_body" }, 400);
      throw err;
    }
    return updated ? c.json(updated) : c.json({ error: "not_found" }, 404);
  });

  routes.delete("/:id", requireOwner, (c) =>
    spaces.delete(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "not_found" }, 404));

  return routes;
}
