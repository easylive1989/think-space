import { Hono } from "hono";
import { isDay, type ReviewThreads } from "@think/shared";
import type { AppDeps, AppEnv } from "./app";
import { agentRoutes } from "./agent-routes";
import { requireOwner } from "./space-routes";
import { DomainError } from "../domain/errors";
import { parseBody, reviewAskBody, reviewDayBody, reviewTodosBody, smallBodyLimit } from "./validation";

/**
 * 和 AI 一起回顧 (docs/superpowers/specs/2026-12-23-review-chat-design.md): GET /api/review/invite (the day to ask about,
 * or null), POST /api/review/invite/dismiss (今天不用), POST /api/review/<day>/todos (the todos chosen of the ones the AI
 * offered; 409 "offer_gone" once answered), POST /api/review/<day>/asks (what
 * the owner says of a todo it asked about; 409 with what is there when it was changed since), and a day's conversation under /api/review/<day>/ai, the way an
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
  // a day's threads (one, unless deleted and begun again), with what the AI planned, the note it saved and the todos it offered
  routes.get("/:id/ai/threads", (c) => {
    const day = c.req.param("id");
    if (!isDay(day)) return c.json({ error: "not_found" }, 404);
    c.header("Cache-Control", "no-store");
    const { planned, noteId, offer, asks } = reviewChats.about(day);
    const note = noteId ? reading.readArticle(noteId) : undefined;
    const view: ReviewThreads = {
      threads: agents.threads("review", day),
      ...(planned ? { planned } : {}),
      ...(note ? { note: { id: note.id, title: note.title } } : {}),
      ...(offer ? { todos: offer } : {}),
      ...(asks ? { asks } : {}),
    };
    return c.json(view);
  });
  routes.post("/:id/todos", smallBodyLimit, async (c) => {
    const day = c.req.param("id");
    if (!isDay(day)) return c.json({ error: "not_found" }, 404);
    const body = await parseBody(c, reviewTodosBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json({ added: reviewChats.answerTodos(day, body.offer, body.todos) });
    } catch (err) {
      if (err instanceof DomainError && err.code === "offer_gone") return c.json({ error: err.code }, 409);
      if (err instanceof DomainError && err.code === "invalid_choice") return c.json({ error: "invalid_body" }, 400);
      throw err;
    }
  });
  routes.post("/:id/asks", smallBodyLimit, async (c) => {
    const day = c.req.param("id");
    if (!isDay(day)) return c.json({ error: "not_found" }, 404);
    const body = await parseBody(c, reviewAskBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    const answered = reviewChats.answerAsk(day, body.todo, body.base, body.state);
    if (!answered) return c.json({ error: "not_found" }, 404);
    return answered.ok ? c.json(answered.todo) : c.json({ error: "conflict", current: answered.todo }, 409);
  });
  routes.route("/", agentRoutes(deps, "review", (_deps, id) => isDay(id)));
  return routes;
}
