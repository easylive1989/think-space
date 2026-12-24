import { Hono } from "hono";
import { isDay, type ReviewThreads } from "@think/shared";
import type { AppDeps, AppEnv } from "./app";
import { agentRoutes } from "./agent-routes";
import { requireOwner } from "./space-routes";
import { parseBody, reviewDayBody, smallBodyLimit } from "./validation";

/**
 * 和 AI 一起回顧 (docs/superpowers/specs/2026-12-23-review-chat-design.md): GET /api/review/invite (the day to ask about,
 * or null), POST /api/review/invite/dismiss (今天不用), and a day's conversation under /api/review/<day>/ai, the way an
 * article's is under /api/articles/<id>/ai. Owner only: everyone else gets the same 401; a read-only token's POST is
 * refused before this (403). The trial has none (404).
 */
export function reviewChatRoutes(deps: AppDeps) {
  const { services: { reviewChats, agents, reading } } = deps;
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);
  routes.get("/invite", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ invite: reviewChats.invite() });
  });
  routes.post("/invite/dismiss", smallBodyLimit, async (c) => {
    const body = await parseBody(c, reviewDayBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    reviewChats.dismiss(body.day);
    return c.body(null, 204);
  });
  // a day's threads (one, unless deleted and begun again), with what the AI planned and the note it saved
  routes.get("/:id/ai/threads", (c) => {
    const day = c.req.param("id");
    if (!isDay(day)) return c.json({ error: "not_found" }, 404);
    c.header("Cache-Control", "no-store");
    const { planned, noteId } = reviewChats.about(day);
    const note = noteId ? reading.readArticle(noteId) : undefined;
    const view: ReviewThreads = {
      threads: agents.threads("review", day),
      ...(planned ? { planned } : {}),
      ...(note ? { note: { id: note.id, title: note.title } } : {}),
    };
    return c.json(view);
  });
  routes.route("/", agentRoutes(deps, "review", (_deps, id) => isDay(id)));
  return routes;
}
