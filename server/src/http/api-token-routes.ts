import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner, requireSession } from "./space-routes";
import { smallBodyLimit } from "./validation";
import { DomainError } from "../domain/errors";

/** 帳號頁's API tokens (多帳號 Task 3): the owner's only; a visitor gets the same 401 as everywhere. A token lists them,
 * but making and revoking them takes the owner's browser (a leaked token makes no others) */
export function apiTokenRoutes({ services: { apiTokens } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);
  routes.get("/", (c) => c.json(apiTokens.list()));
  routes.post("/", requireSession, smallBodyLimit, async (c) => {
    const body = await c.req.json().catch(() => null) as { name?: unknown; readOnly?: unknown } | null;
    if (body?.readOnly !== undefined && typeof body.readOnly !== "boolean") return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json(apiTokens.create(body?.name, { readOnly: body?.readOnly === true }), 201);
    } catch (err) {
      if (err instanceof DomainError && err.code === "invalid_name") return c.json({ error: "invalid_name" }, 400);
      throw err;
    }
  });
  routes.delete("/:id", requireSession, (c) => {
    try {
      apiTokens.revoke(c.req.param("id"));
      return c.body(null, 204);
    } catch (err) {
      if (err instanceof DomainError && err.code === "token_not_found") return c.json({ error: "not_found" }, 404);
      throw err;
    }
  });
  return routes;
}
