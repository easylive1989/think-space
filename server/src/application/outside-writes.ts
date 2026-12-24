import { articlePlaces, type ElementConflict, type SaveBatch } from "@think/shared";
import { articleTitle, isFixedArticle, type Article } from "../domain/article";
import { DomainError } from "../domain/errors";
import type { ArticleRepository } from "../domain/repositories";
import type { AgentJobService } from "./agent-job-service";
import { opened, proposedBoard, writeBoard, type BoardDeps, type BoardWords } from "./agent-tools/board-writes";
import type { UnitOfWork } from "./unit-of-work";

/**
 * Writes from outside the site, the Claude connector's and the CLI's
 * (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 7): what they would change of an article or a board
 * that is there is proposed, as AI 生成's changes are, and written when the owner applies it. They read what waits as
 * proposed, so one write goes on from another.
 */

/** the proposal a write went into: none when it came to change nothing */
interface OutsideProposal { id: string; places: number }

type BoardProposed =
  | { ok: false; conflicts: ElementConflict[] }
  /** the versions and revision the board would have (as the next read shows it) */
  | { ok: true; versions: Record<string, number>; revision: number; proposal?: OutsideProposal };

type ArticleProposed =
  | { ok: false; conflict: { version: number } }
  /** the article as proposed (its version is the one it has: nothing was written) */
  | { ok: true; article: Article; proposal?: OutsideProposal };

export interface OutsideWrites {
  /** the board with what waits for it (`proposed`: something does); undefined when there is no such board */
  board(spaceId: string): (ReturnType<typeof opened> & { proposed: boolean }) | undefined;
  /**
   * a save as a proposal: checked as the save it would be (so the board's own refusals are thrown as they are), on the
   * board as proposed. DomainError "ai_busy", "proposal_waiting" (agent-job-service.ts `outside`), "space_not_found"
   */
  saveBoard(source: string, spaceId: string, batch: SaveBatch): BoardProposed;
  /** an article in 文件 with what waits for it; `article` untouched when nothing does */
  article<A extends Pick<Article, "id" | "version" | "title" | "body">>(article: A): A & { proposed?: true };
  /**
   * a new title or body as a proposal. Undefined: no such article in 文件; "direct": an HTML article, which is never
   * proposed for (it is written as before). DomainError "ai_busy", "proposal_waiting"
   */
  editArticle(source: string, id: string, edit: { base: number; title?: string; body?: string }): ArticleProposed | "direct" | undefined;
  /** throws what editArticle would refuse an article in 文件 with ("ai_busy", "proposal_waiting"), writing nothing */
  mayEditArticle(source: string, id: string): void;
}

const WORDS: BoardWords = { failed: "", conflict: () => "", changed: "", gone: "" };

export function createOutsideWrites(deps: BoardDeps & { uow: UnitOfWork; articles: ArticleRepository; agents: () => Pick<AgentJobService, "outside" | "proposed" | "waiting"> }): OutsideWrites {
  const proposalOf = (scope: "article" | "space", scopeId: string): OutsideProposal | undefined => {
    const p = deps.agents().waiting(scope, scopeId)?.proposal;
    return p && { id: p.id, places: p.places };
  };

  /** a proposal the article outran can never be applied: it is let go, whoever made it, and blocks no one */
  const dropOutrun = (id: string, version: number) => {
    const { proposals } = deps.agents().proposed("article", id);
    const waits = proposals.pending();
    if (waits && waits.base !== version) proposals.outdate();
  };

  return {
    mayEditArticle(source, id) {
      const found = deps.articles.get(id);
      if (!found || isFixedArticle(found)) return;
      dropOutrun(id, found.version);
      deps.agents().outside("article", id, source);
    },

    board(spaceId) {
      const context = deps.agents().proposed("space", spaceId);
      const o = proposedBoard(deps, spaceId, context);
      // (asked after: a proposal the board outran was let go while looking)
      return o && { ...o, proposed: !!context.proposals.pending() };
    },

    saveBoard(source, spaceId, batch) {
      // (looked at first: a proposal the board outran is let go, whoever made it, and blocks no one)
      proposedBoard(deps, spaceId, deps.agents().proposed("space", spaceId));
      const context = deps.agents().outside("space", spaceId, source);
      if (!batch.upserts.length && !batch.deletes.length) {
        const proposal = proposalOf("space", spaceId);
        return { ok: true, versions: {}, revision: proposedBoard(deps, spaceId, context)?.revision ?? 0, ...(proposal ? { proposal } : {}) };
      }
      let saved: { versions: Record<string, number>; revision: number } | undefined;
      const outcome = writeBoard(deps, spaceId, context, new Map(), WORDS, () => ({
        batch, summary: "", answer: (versions, revision) => { saved = { versions, revision }; return {}; },
      }));
      if (!saved) {
        if (!deps.canvas.open("owner", spaceId)) throw new DomainError("space_not_found");
        // (which of them is not told apart: none was written, and the caller reads again)
        void outcome;
        return { ok: false, conflicts: [...batch.upserts.map((u) => u.id), ...batch.deletes].map((id): ElementConflict => ({ id, version: 0, deleted: false })) };
      }
      const proposal = proposalOf("space", spaceId);
      return { ok: true, ...saved, ...(proposal ? { proposal } : {}) };
    },

    article(article) {
      const waits = deps.agents().proposed("article", article.id).proposals.pending();
      if (!waits || waits.base !== article.version) return article;
      const { title, body } = (waits.content as { after: { title: string; body: string } }).after;
      return { ...article, title, body, proposed: true };
    },

    editArticle(source, id, edit) {
      const found = deps.articles.get(id);
      if (!found) return undefined;
      if (isFixedArticle(found)) return "direct";
      dropOutrun(id, found.version);
      const context = deps.agents().outside("article", id, source);
      return deps.uow.run((): ArticleProposed | undefined => {
        const current = deps.articles.get(id);
        if (!current) return undefined;
        if (current.version !== edit.base) return { ok: false, conflict: { version: current.version } };
        const waits = context.proposals.pending();
        const fits = waits && waits.base === current.version;
        const draft = fits ? (waits.content as { after: { title: string; body: string } }).after : { title: current.title, body: current.body };
        const before = { title: current.title, body: current.body };
        const after = { title: edit.title?.trim() ? articleTitle(edit.title, "") : draft.title, body: edit.body ?? draft.body };
        const same = after.title === before.title && after.body === before.body;
        const places = same ? 0 : Math.max(1, articlePlaces(before, after));
        if (waits && !fits) context.proposals.outdate();
        if (places) context.proposals.put({ base: current.version, content: { before, after }, places });
        else if (fits) context.proposals.withdraw();
        const proposal = places ? proposalOf("article", id) : undefined;
        return { ok: true, article: { ...current, ...after }, ...(proposal ? { proposal } : {}) };
      });
    },
  };
}
