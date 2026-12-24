import { Hono } from "hono";
import type { WaitingProposal } from "@think/shared";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";

/**
 * Every proposal that waits for the owner's yes (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 8):
 * AI 生成's on the site, and what the Claude connector and the CLI would change. The nav counts them and a page lists
 * them; each is read and decided where it is (the article's or the board's own routes). Owner only: a visitor gets the
 * same 401.
 */
export function proposalRoutes({ services: { agents, reading, spaces } }: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.get("/", requireOwner, (c) => {
    c.header("Cache-Control", "no-store");
    const boards = new Map(spaces.list("owner").map((s) => [s.id, s]));
    const waiting = agents.waitingAll().flatMap((p): WaitingProposal[] => {
      const about = { id: p.id, scopeId: p.scopeId, places: p.places, updatedAt: p.updatedAt, ...(p.source ? { source: p.source } : {}) };
      if (p.scope === "article") {
        const article = reading.getArticle(p.scopeId);
        // one the article outran can no longer be applied: it does not wait for a yes
        return article && article.version === p.base ? [{ ...about, scope: "article", title: article.title }] : [];
      }
      const board = p.scope === "space" ? boards.get(p.scopeId) : undefined;
      return board ? [{ ...about, scope: "space", title: board.name, ...(board.kind ? { boardKind: board.kind } : {}) }] : [];
    });
    return c.json({ waiting });
  });
  return routes;
}
