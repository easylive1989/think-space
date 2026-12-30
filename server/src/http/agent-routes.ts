import { Hono, type Context } from "hono";
import type { AgentScope } from "@think/shared";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { DomainError } from "../domain/errors";
import { agentPickBody, agentStartBody, parseBody, requestKeys, writeBodyLimit } from "./validation";

const safeJson = (text: string): unknown => { try { return JSON.parse(text); } catch { return undefined; } };

const REFUSALS: Partial<Record<string, [number, string]>> = {
  ai_busy: [409, "ai_busy"], no_api_key: [409, "no_api_key"], html_article: [409, "html_article"], pdf_article: [409, "pdf_article"], wrong_board_kind: [409, "wrong_board_kind"],
  changed_since: [409, "changed_since"], nothing_to_undo: [409, "nothing_to_undo"], proposal_closed: [409, "proposal_closed"], proposal_changed: [409, "proposal_changed"],
  proposal_not_found: [404, "not_found"],
  // what is attached is kept with the thread: the account's disk has to have room for it
  quota_exceeded: [413, "quota_exceeded"], uploads_busy: [429, "uploads_busy"],
  job_not_found: [404, "not_found"], thread_not_found: [404, "not_found"], article_not_found: [404, "not_found"], space_not_found: [404, "not_found"],
  review_not_found: [404, "not_found"],
};

/**
 * AI 生成 on an article (owner only: a visitor gets the same 401 for any article,
 * docs/superpowers/specs/2026-11-25-ai-agent-design.md 1.4). A message runs on the server to its end and writes the
 * article itself; the page reads the thread as it goes and puts the new article in.
 */
/** a DomainError of AI 生成 (and 問 AI) as its HTTP answer; anything else is thrown on */
export function agentRefusal(c: Context<AppEnv>, err: unknown) {
  const r = err instanceof DomainError ? REFUSALS[err.code] : undefined;
  if (r) return c.json({ error: r[1] }, r[0] as 404 | 409 | 413 | 429);
  throw err;
}

export function agentRoutes(deps: AppDeps, scope: AgentScope, known: (deps: AppDeps, id: string) => boolean) {
  const { services: { agents } } = deps;
  const routes = new Hono<AppEnv>();
  routes.use("/:id/ai", requireOwner);
  routes.use("/:id/ai/*", requireOwner);

  const guard = (c: Context<AppEnv>, work: (id: string) => Response | Promise<Response>) => {
    const id = c.req.param("id")!;
    if (!known(deps, id)) return c.json({ error: "not_found" }, 404);
    c.header("Cache-Control", "no-store");
    try {
      return work(id);
    } catch (err) {
      return agentRefusal(c, err);
    }
  };

  // the 生成's provider's key comes with the message (the browser keeps it) and is held until the message ends
  routes.post("/:id/ai", writeBodyLimit, async (c) => {
    const body = await parseBody(c, agentStartBody);
    const keys = requestKeys(c);
    if (!body || !keys || body.todo !== undefined) return c.json({ error: "invalid_body" }, 400);
    return guard(c, (id) => c.json(agents.start(scope, id, body, keys), 202));
  });
  routes.get("/:id/ai/threads", (c) => guard(c, (id) => {
    const waiting = agents.waiting(scope, id);
    return c.json({ threads: agents.threads(scope, id), ...(waiting ? { waiting } : {}) });
  }));
  routes.get("/:id/ai/threads/:thread", (c) =>
    guard(c, (id) => c.json(agents.thread(scope, id, c.req.param("thread"), c.req.query("pending") === "1"))));
  routes.delete("/:id/ai/threads/:thread", (c) => guard(c, (id) => {
    agents.deleteThread(scope, id, c.req.param("thread"));
    return c.body(null, 204);
  }));
  routes.post("/:id/ai/jobs/:job/stop", (c) => guard(c, (id) => c.json(agents.stop(scope, id, c.req.param("job")))));
  routes.post("/:id/ai/jobs/:job/undo", (c) => guard(c, (id) => c.json(agents.undo(scope, id, c.req.param("job")))));
  // what a message proposes (docs/superpowers/specs/2026-12-02-ai-proposals-design.md): read in full, applied or let go
  routes.get("/:id/ai/proposals/:proposal", (c) => guard(c, (id) => {
    const p = agents.proposal(scope, id, c.req.param("proposal"));
    // a board's proposal keeps the agent's writes to replay them (`batches`): the page gets what they come to
    const { batches: _, ...content } = p.content as { batches?: unknown };
    return c.json({ id: p.id, status: p.status, places: p.places, base: p.base, updatedAt: p.updatedAt, ...content });
  }));
  // with `only`: just those places of it (picked on the proposal as it was read: `seen`); without a body, all of it
  routes.post("/:id/ai/proposals/:proposal/apply", writeBodyLimit, async (c) => {
    const sent = (await c.req.text()).trim();
    const pick = sent ? agentPickBody.safeParse(safeJson(sent)) : undefined;
    if (pick && !pick.success) return c.json({ error: "invalid_body" }, 400);
    // a board's places are its elements (left out by id), an article's its title and hunks
    const only = pick?.data.only;
    if (only && (scope === "space" ? only.title !== undefined || only.hunks !== undefined || !only.declined : only.declined !== undefined)) return c.json({ error: "invalid_body" }, 400);
    return guard(c, (id) => c.json(agents.applyProposal(scope, id, c.req.param("proposal"), pick?.data)));
  });
  routes.post("/:id/ai/proposals/:proposal/reject", (c) => guard(c, (id) => c.json(agents.rejectProposal(scope, id, c.req.param("proposal")))));
  return routes;
}
