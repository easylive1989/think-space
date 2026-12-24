import { Hono, type Context } from "hono";
import { ASK_SCOPE_ID } from "@think/shared";
import type { AppDeps, AppEnv } from "./app";
import { agentRefusal } from "./agent-routes";
import { requireOwner } from "./space-routes";
import { agentStartBody, parseBody, requestKeys, writeBodyLimit } from "./validation";

/**
 * 問 AI (docs/superpowers/specs/2026-12-01-ask-ai-design.md 2): the account's one set of threads, under /api/ask/ai the
 * way an article's are under /api/articles/<id>/ai (the page's client is the same). Owner only: everyone else gets the
 * same 401; a read-only token's POST is refused before this (403).
 */
export function askRoutes(deps: AppDeps) {
  const { services: { agents } } = deps;
  const routes = new Hono<AppEnv>();
  routes.use("/ai", requireOwner);
  routes.use("/ai/*", requireOwner);
  const scope = "ask" as const;
  const site = ASK_SCOPE_ID;

  const guard = (c: Context<AppEnv>, work: () => Response | Promise<Response>) => {
    c.header("Cache-Control", "no-store");
    try {
      return work();
    } catch (err) {
      return agentRefusal(c, err);
    }
  };

  routes.post("/ai", writeBodyLimit, async (c) => {
    const body = await parseBody(c, agentStartBody);
    const keys = requestKeys(c);
    // 問 AI reads: pictures and files may come with a question, nothing of an article or a whiteboard is sent along
    if (!body || !keys || body.selection !== undefined || body.cursor || body.selected || body.view) {
      return c.json({ error: "invalid_body" }, 400);
    }
    return guard(c, () => c.json(agents.start(scope, site, body, keys), 202));
  });
  routes.get("/ai/threads", (c) => guard(c, () => c.json({ threads: agents.threads(scope, site) })));
  routes.get("/ai/threads/:thread", (c) =>
    guard(c, () => c.json(agents.thread(scope, site, c.req.param("thread"), c.req.query("pending") === "1"))));
  routes.delete("/ai/threads/:thread", (c) => guard(c, () => {
    agents.deleteThread(scope, site, c.req.param("thread"));
    return c.body(null, 204);
  }));
  routes.post("/ai/jobs/:job/stop", (c) => guard(c, () => c.json(agents.stop(scope, site, c.req.param("job")))));
  return routes;
}

/** every AI conversation, of 問 AI and of each article and board (docs/superpowers/specs/2026-12-16-one-ai-entry-design.md 3); owner only */
export function aiThreadRoutes(deps: AppDeps) {
  const { services: { agents } } = deps;
  const routes = new Hono<AppEnv>();
  routes.use("/threads", requireOwner);
  routes.get("/threads", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ threads: agents.allThreads() });
  });
  return routes;
}
