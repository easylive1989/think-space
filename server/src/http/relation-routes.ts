import { Hono } from "hono";
import { z } from "zod";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { viewerOf } from "../domain/viewer";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_LOOKUP = 200;

const searchQuery = z.object({
  q: z.string().max(200).default(""),
  spaceId: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export function relationRoutes({ relations }: AppDeps) {
  const routes = new Hono<AppEnv>();

  // the owner's alone: a visitor gets the same 401 whatever the ids
  routes.get("/lookup", requireOwner, (c) => {
    const ids = (c.req.query("ids") ?? "").split(",").filter(Boolean);
    if (ids.length === 0 || ids.length > MAX_LOOKUP || !ids.every((id) => ID.test(id))) {
      return c.json({ error: "invalid_body" }, 400);
    }
    // with articles' excerpts: a canvas draws its 文章卡 from them
    return c.json(relations.lookup(ids, viewerOf(c.get("owner")), { excerpts: true }));
  });

  routes.get("/search", requireOwner, (c) => {
    const parsed = searchQuery.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
    const { q, spaceId, limit } = parsed.data;
    return c.json(relations.searchTargets(q, { spaceId, limit }));
  });

  // the owner's alone, as the space list is: a visitor's canvas shows no relations
  routes.get("/:id/relations", requireOwner, (c) => {
    const result = relations.relations(c.req.param("id"), viewerOf(c.get("owner")));
    // missing and deleted answer alike
    return result ? c.json(result) : c.json({ error: "not_found" }, 404);
  });

  return routes;
}
