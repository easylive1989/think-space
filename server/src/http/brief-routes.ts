import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { DomainError } from "../domain/errors";
import { requestKeys } from "./validation";

/** a brief's refused rule as HTTP */
function briefRefusal(err: unknown) {
  if (!(err instanceof DomainError)) throw err;
  if (err.code === "article_not_found") return { body: { error: "not_found" }, status: 404 as const };
  if (err.code === "no_api_key" || err.code === "not_in_inbox" || err.code === "too_short") return { body: { error: err.code }, status: 409 as const };
  throw err;
}

/**
 * AI 簡介 (2026-12-03): a brief of an article still in the inbox, written in the background with the key the request
 * brought, and kept as its summary. The owner's alone: everyone else gets the same 401 whatever exists. Not in the
 * trial (not mounted there)
 */
export function briefRoutes({ services: { reading, briefs } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);
  const known = (id: string) => !!(reading.getArticle(id) ?? reading.getInboxArticle(id));

  routes.post("/:id/brief", (c) => {
    const keys = requestKeys(c);
    if (!keys) return c.json({ error: "invalid_body" }, 400);
    try {
      // ?sections=1: only 逐段大意 again (its brief kept)
      return c.json(briefs.start(c.req.param("id"), keys, { sections: c.req.query("sections") === "1" }), 202);
    } catch (err) {
      const r = briefRefusal(err);
      return c.json(r.body, r.status);
    }
  });

  routes.get("/:id/brief", (c) => {
    if (!known(c.req.param("id"))) return c.json({ error: "not_found" }, 404);
    return c.json(briefs.progress(c.req.param("id")));
  });

  routes.post("/:id/brief/cancel", (c) => {
    if (!known(c.req.param("id"))) return c.json({ error: "not_found" }, 404);
    briefs.cancel(c.req.param("id"));
    return c.json(briefs.progress(c.req.param("id")));
  });

  return routes;
}
