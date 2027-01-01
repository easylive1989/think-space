import { Hono, type Context } from "hono";
import type { AppDeps, AppEnv } from "./app";
import { requireOwner } from "./space-routes";
import { asksToPropose, elementBodyLimit, parseBody, placeArticleBody, placeCardBody, PROPOSING_CLIENT, saveBatchBody, smallBodyLimit } from "./validation";
import { DomainError } from "../domain/errors";

export function elementRoutes({ services: { spaces, canvas, outside, trash }, relations, now }: AppDeps) {
  const routes = new Hono<AppEnv>();

  // the owner's alone: a visitor gets the same 401 whatever exists
  routes.get("/:id/elements", requireOwner, (c) => {
    // (the CLI reads a board with what waits for the owner's yes: its next write goes on from it)
    const proposing = !!outside && asksToPropose(c);
    const opened = proposing ? outside.board(c.req.param("id")) : canvas.open(c.req.param("id"));
    if (!opened) {
      // a space in the trash: the owner is told so, and can bring it back
      // (the trial has no trash)
      const inTrash = trash?.notice(c.req.param("id"));
      return c.json({ error: "not_found", ...(inTrash?.kind === "space" ? { trash: inTrash } : {}) }, 404);
    }
    const { space, elements, revision, cardRevision, sharedCards } = opened;
    if ("proposed" in opened && opened.proposed) return c.json({ space, elements, revision, cardRevision, sharedCards, proposed: true });
    // ?shared=1: only the shared cards, for an open canvas whose cards another space rewrote
    if (c.req.query("shared") === "1") return c.json({ cardRevision, sharedCards, elements: elements.filter((e) => e.cardId) });
    // ?ids=a,b: only these (those not among the answer are deleted or never were), for an open canvas another writer
    // (AI 生成) changed: with the revision they were read at
    const ids = c.req.query("ids");
    if (ids !== undefined) {
      const wanted = new Set(ids.split(",").filter(Boolean).slice(0, 1000));
      const picked = elements.filter((e) => wanted.has(e.id));
      return c.json({
        revision, cardRevision, elements: picked,
        sharedCards: Object.fromEntries(picked.filter((e) => sharedCards[e.id]).map((e) => [e.id, sharedCards[e.id]!])),
      });
    }
    return c.json({ space, elements, revision, cardRevision, sharedCards });
  });

  // cards mentioning the whole space
  routes.get("/:id/mentioned-by", requireOwner, (c) => {
    const found = relations.mentionedBy(c.req.param("id"));
    return found ? c.json(found) : c.json({ error: "not_found" }, 404);
  });

  // polled by open canvases: tiny, never cached
  routes.get("/:id/revision", requireOwner, (c) => {
    const revisions = spaces.revisions(c.req.param("id"));
    if (!revisions) return c.json({ error: "not_found" }, 404);
    c.header("Cache-Control", "no-store");
    return c.json(revisions);
  });

  /** what a shared-card write refused, as an answer */
  const cardError = (c: Context<AppEnv>, err: unknown) => {
    if (!(err instanceof DomainError)) throw err;
    if (err.code === "space_not_found") return c.json({ error: "not_found" }, 404);
    if (err.code === "article_not_found") return c.json({ error: "article_not_found" }, 404);
    if (err.code === "card_not_found") return c.json({ error: "card_not_found" }, 404);
    if (err.code === "already_in_space") return c.json({ error: "already_in_space" }, 409);
    if (err.code === "wrong_board_kind") return c.json({ error: "wrong_board_kind" }, 409);
    throw err;
  };

  // shows a card of another space here too, as a copy kept in step with it
  routes.post("/:id/cards", requireOwner, smallBodyLimit, async (c) => {
    const body = await parseBody(c, placeCardBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json(canvas.place(c.req.param("id"), body.from, body.center));
    } catch (err) {
      return cardError(c, err);
    }
  });

  // 插入白板: an article as a card here
  routes.post("/:id/articles", requireOwner, smallBodyLimit, async (c) => {
    const body = await parseBody(c, placeArticleBody);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    try {
      return c.json(canvas.placeArticle(c.req.param("id"), body.articleId));
    } catch (err) {
      return cardError(c, err);
    }
  });

  routes.post("/:id/elements/:elementId/unshare", requireOwner, (c) => {
    try {
      canvas.unshare(c.req.param("id"), c.req.param("elementId"));
      return c.json({ ok: true });
    } catch (err) {
      return cardError(c, err);
    }
  });

  routes.put(
    "/:id/elements",
    requireOwner,
    elementBodyLimit,
    async (c) => {
      const batch = await parseBody(c, saveBatchBody);
      if (!batch) return c.json({ error: "invalid_body" }, 400);
      try {
        if (outside && asksToPropose(c)) {
          // not written: kept as a proposal (202), with the versions the board would have
          const r = outside.saveBoard(PROPOSING_CLIENT, c.req.param("id"), batch);
          if (!r.ok) return c.json({ savedAt: now(), versions: {}, conflicts: r.conflicts, revision: canvas.open(c.req.param("id"))?.revision ?? 0 });
          const answer = { savedAt: now(), versions: r.versions, conflicts: [], revision: r.revision };
          return r.proposal ? c.json({ ...answer, proposed: r.proposal }, 202) : c.json(answer);
        }
        return c.json(canvas.save(c.req.param("id"), batch));
      } catch (err) {
        if (err instanceof DomainError && (err.code === "ai_busy" || err.code === "proposal_waiting")) return c.json({ error: err.code }, 409);
        if (err instanceof DomainError && err.code === "space_not_found") return c.json({ error: "not_found" }, 404);
        if (err instanceof DomainError && err.code === "element_in_other_space") {
          return c.json({ error: "element_in_other_space", id: err.elementId }, 409);
        }
        // what this kind of board does not hold (domain/board-kind); a mind map's centre kept (domain/mind-map)
        if (err instanceof DomainError && err.code === "wrong_board_kind") return c.json({ error: "wrong_board_kind" }, 409);
        if (err instanceof DomainError && err.code === "invalid_mind_map") return c.json({ error: "invalid_mind_map" }, 400);
        // a causal loop diagram's chart kept (domain/loop-diagram)
        if (err instanceof DomainError && err.code === "invalid_loop_diagram") return c.json({ error: "invalid_loop_diagram" }, 400);
        throw err;
      }
    },
  );

  return routes;
}
