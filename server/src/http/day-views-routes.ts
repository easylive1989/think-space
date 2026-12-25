import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { parseBody, reviewSettingsBody, smallBodyLimit, viewBody } from "./validation";

/**
 * What 和 AI 一起回顧 goes by: the owner's pages say what they open, for how long and
 * how far in (POST /api/views, every so often while it is read), and whether opening the site asks
 * to go over a day (GET, PUT /api/settings/review). Owner only, a visitor gets the same 401 for anything; a read-only
 * token's writes are refused before this (403). The trial has none (404).
 */
export function dayViewsRoutes({ services: { dayViews } }: AppDeps) {
  const views = new Hono<AppEnv>();
  views.use("*", requireOwner);
  views.post("/", smallBodyLimit, async (c) => {
    const body = await parseBody(c, viewBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    return dayViews.record(body) ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
  });

  const settings = new Hono<AppEnv>();
  settings.use("*", requireOwner);
  settings.get("/", (c) => c.json(dayViews.settings()));
  settings.put("/", smallBodyLimit, async (c) => {
    const body = await parseBody(c, reviewSettingsBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    return c.json(dayViews.saveSettings(body));
  });
  return { views, settings };
}
