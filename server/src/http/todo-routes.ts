import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { DomainError } from "../domain/errors";
import { requireOwner } from "./space-routes";
import { changeTodoBody, newTodoBody, parseBody, smallBodyLimit, todoNoteBody } from "./validation";

/**
 * 待辦 (docs/superpowers/specs/2026-12-30-review-todos-design.md): GET /api/todos (?state=ended; ?thread=<id>: the one worked on in
 * that conversation, in a list), POST /api/todos/<id>/notes (a note that came of it), POST /api/todos,
 * PATCH /api/todos/<id> naming the version it changes (409 with what is there otherwise). The owner's alone, the same
 * 401 for everyone else.
 */
export function todoRoutes({ services: { todos } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.use("*", requireOwner);

  routes.get("/", (c) => {
    const thread = c.req.query("thread");
    if (thread !== undefined) {
      c.header("Cache-Control", "no-store");
      const todo = todos.ofThread(thread);
      return c.json(todo ? [todo] : []);
    }
    const state = c.req.query("state") ?? "open";
    if (state !== "open" && state !== "ended") return c.json({ error: "invalid_query" }, 400);
    c.header("Cache-Control", "no-store");
    return c.json(state === "open" ? todos.open() : todos.ended());
  });

  routes.post("/", smallBodyLimit, async (c) => {
    const body = await parseBody(c, newTodoBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    return c.json(todos.add(body.text), 201);
  });

  routes.post("/:id/notes", smallBodyLimit, async (c) => {
    const body = await parseBody(c, todoNoteBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    const todo = todos.attachNote(c.req.param("id"), body.article);
    return todo ? c.json(todo) : c.json({ error: "not_found" }, 404);
  });

  routes.patch("/:id", smallBodyLimit, async (c) => {
    const body = await parseBody(c, changeTodoBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    const { base, ...change } = body;
    try {
      const changed = todos.change(c.req.param("id"), base, change);
      if (!changed) return c.json({ error: "not_found" }, 404);
      return changed.ok ? c.json(changed.todo) : c.json({ error: "conflict", current: changed.todo }, 409);
    } catch (err) {
      if (err instanceof DomainError && err.code === "invalid_change") return c.json({ error: err.code }, 400);
      throw err;
    }
  });
  return routes;
}
