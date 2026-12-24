import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { parseBody, reviewDayBody, reviewSettingsBody, smallBodyLimit, viewBody } from "./validation";

/**
 * 每日回顧 (2026-12-11): the owner's pages say what they open (POST /api/views), and a day's review can be made now
 * (POST /api/daily-review: what the e2e uses instead of waiting for 5:00; once a day). Owner only, a visitor gets the
 * same 401; a read-only token is refused (app.ts). Whether reviews are made and at which hour: GET / PUT
 * /api/settings/review
 */
export function dailyReviewRoutes({ services: { reviews } }: AppDeps) {
  const views = new Hono<AppEnv>();
  views.use("*", requireOwner);
  views.post("/", smallBodyLimit, async (c) => {
    const body = await parseBody(c, viewBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    return reviews.record(body.kind, body.id) ? c.body(null, 204) : c.json({ error: "not_found" }, 404);
  });

  const review = new Hono<AppEnv>();
  review.use("*", requireOwner);
  review.post("/", smallBodyLimit, async (c) => {
    const body = await parseBody(c, reviewDayBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    return c.json(reviews.make(body.day));
  });

  const settings = new Hono<AppEnv>();
  settings.use("*", requireOwner);
  settings.get("/", (c) => c.json(reviews.settings()));
  settings.put("/", smallBodyLimit, async (c) => {
    const body = await parseBody(c, reviewSettingsBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    return c.json(reviews.saveSettings(body));
  });
  return { views, review, settings };
}
