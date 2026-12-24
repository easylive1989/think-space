import { Hono } from "hono";
import { z } from "zod";
import type { AppDeps, AppEnv } from "./app";
import { viewerOf } from "../domain/viewer";
import { requireOwner } from "./space-routes";

const query = z.object({
  q: z.string().trim().min(1).max(200),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export function searchRoutes({ search }: AppDeps) {
  const routes = new Hono<AppEnv>();

  // the owner's alone: a visitor finds nothing beyond the canvas they were sent
  routes.get("/", requireOwner, (c) => {
    const parsed = query.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
    return c.json(search.search(parsed.data.q, viewerOf(c.get("owner")), { limit: parsed.data.limit }));
  });

  return routes;
}
