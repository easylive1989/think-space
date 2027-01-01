import { articleCardOf, buildCardCopy, DraftError, placeArticleCard, SpaceDraft, type CardPlacement, type SaveBatch, type SaveResult } from "@think/shared";
import { planArticleCards } from "../domain/article-card";
import { planBoardCards } from "../domain/board-card";
import { planPageCards } from "../domain/page-card";
import { changesCanvas, planSave, withoutCardShapes, type CanvasElement } from "../domain/canvas";
import {
  copiesLeavingOnRestore, planCopyUpdates, planPlacement, planUnshare, spacesShowingUpdates,
} from "../domain/shared-card";
import { DomainError } from "../domain/errors";
import { cleanCardTitle } from "@think/shared";
import { checkBoardKind } from "../domain/board-kind";
import { checkMindSave } from "../domain/mind-map";
import { checkLoopSave } from "../domain/loop-diagram";
import { highlightNamed, planQuoteCards, type QuotePlan, type QuoteCardSource } from "../domain/highlight-card";
import type { ElementRepository, SpaceRepository } from "../domain/repositories";
import type { Space } from "../domain/space";
import type { UnitOfWork } from "./unit-of-work";

interface OpenedCanvas {
  space: Space;
  elements: CanvasElement[];
  /** how often this space itself changed (domain/shared-card Revisions) */
  revision: number;
  /** moves when a write in another space rewrote shared cards here */
  cardRevision: number;
  /** for each shared card here (by this space's element id), its copies in other spaces */
  sharedCards: Record<string, CardPlacement[]>;
}

/** what the card wall changes about a card: a sticky's text and colour (embeds are not cards: 2026-12-10) */
interface CardChange { text?: string; color?: string; title?: string }

/** a change from the card wall: done, or not (the card changed after `base`); the card's id either way */
type CardWallWrite = { cardId: string; conflict: boolean };

/** a card's new copy in a space, and the space's revision after adding it */
export interface PlacedCard { element: CanvasElement; revision: number }

/** Use cases on a space's canvas: opening it and saving the changes made on it. */
export interface CanvasService {
  /** undefined when the space is missing or deleted */
  open(spaceId: string): OpenedCanvas | undefined;
  /**
   * owner only: the highest z-order index the space ever held, its deleted elements' too (ElementRepository.topIndex);
   * a SpaceDraft made to add to it goes above that
   */
  topIndex(spaceId: string): string | null;
  /**
   * owner only. Atomic: when it throws (DomainError "space_not_found" or "element_in_other_space") nothing is written.
   * Conflicting elements are left out of the save and reported.
   */
  save(spaceId: string, batch: SaveBatch): SaveResult;
  /**
   * owner only: shows a card (or embed) in another space too, as a new copy that shares its text and look with every
   * other copy (domain/shared-card); centred on `center`, else to the right of what the space holds. Throws
   * DomainError "space_not_found", "card_not_found" or "already_in_space".
   */
  place(spaceId: string, fromId: string, center?: { x: number; y: number }): PlacedCard;
  /**
   * owner only (插入白板, an article's ⋯): a new 文章卡 of an article of 文件, to the right of what the space holds.
   * Throws DomainError "space_not_found", "wrong_board_kind", "article_not_found" or "already_in_space" (one card of it
   * is there).
   */
  placeArticle(spaceId: string, articleId: string): { elementId: string; revision: number };
  /**
   * owner only: makes this space's copy of a shared card its own again; nothing else about it changes. Throws
   * DomainError "card_not_found" when the element is not live in this space.
   */
  unshare(spaceId: string, elementId: string): void;
  /**
   * owner only (the card wall): changes a sticky or an embed, by one of its copies at version `base`; every other copy
   * follows (domain/shared-card). Throws DomainError "card_not_found" (not live, or its space is not), "not_editable"
   * (not a sticky or an embed) or "invalid_change" (a change that kind does not take, a link that cannot be embedded).
   */
  editCard(elementId: string, base: number, change: CardChange): CardWallWrite;
  /**
   * owner only (the card wall): deletes a sticky or an embed from every space it is in (the arrows on it go with it,
   * as with the CLI); nothing at all when the copy changed after `base`. Throws like editCard.
   */
  removeCard(elementId: string, base: number): CardWallWrite;
  /**
   * owner only (an article's [[): a sticky note in no board, in the card box (domain/card-box), made first when it is
   * not there yet. It is a shared card from the start, so a board takes it in as a copy of it. Its title is cleaned
   * (cleanCardTitle). Throws DomainError "empty_card" when neither the title nor the text has anything.
   */
  createCard(card: { title?: string; text: string }): { elementId: string; cardId: string };
}

export function createCanvasService(deps: {
  uow: UnitOfWork;
  spaces: SpaceRepository;
  elements: ElementRepository;
  now: () => number;
  /** a new shared card's id */
  newId: () => string;
  /** a live article of 文件 */
  isArticle: (id: string) => boolean;
  /** the live ones among these highlights, as their cards show them (domain/highlight-card) */
  quoteSources?: (highlightIds: readonly string[]) => ReadonlyMap<string, QuoteCardSource>;
}): CanvasService {
  const { uow, spaces, elements } = deps;

  /** the other spaces' copies of the shared cards in this one */
  const elsewhere = (spaceId: string, here: CanvasElement[]): Record<string, CardPlacement[]> => {
    const shared = here.filter((e) => e.cardId);
    if (shared.length === 0) return {};
    const seen = new Map<string, Space | undefined>();
    const spaceOf = (id: string) => {
      if (!seen.has(id)) seen.set(id, spaces.get(id));
      return seen.get(id);
    };
    const byCard = new Map<string, CardPlacement[]>();
    for (const copy of elements.liveCopiesOf(shared.map((e) => e.cardId!))) {
      const space = spaceOf(copy.spaceId);
      if (copy.spaceId === spaceId || !space) continue;
      byCard.set(copy.cardId, [...(byCard.get(copy.cardId) ?? []), { id: copy.id, spaceId: space.id, spaceName: space.name }]);
    }
    const result: Record<string, CardPlacement[]> = {};
    for (const e of shared) {
      const others = byCard.get(e.cardId!);
      if (others) result[e.id] = others;
    }
    return result;
  };

  /** a board, or the card box (which only the card wall's writes reach) */
  const spaceOrBox = (id: string): Space | undefined => {
    const space = spaces.get(id);
    if (space) return space;
    const box = spaces.cardBox();
    return box?.id === id ? box : undefined;
  };

  const openIn = (space: Space): OpenedCanvas => {
    const spaceId = space.id;
    const all = elements.listInSpace(spaceId);
    return {
      space, elements: all, revision: spaces.revision(spaceId)!, cardRevision: spaces.cardRevision(spaceId)!,
      sharedCards: elsewhere(spaceId, all),
    };
  };

  /** a live sticky in a live space (or the card box), and the card it is a copy of */
  const editable = (elementId: string) => {
    const element = elements.find(elementId);
    if (!element || element.deleted || !spaceOrBox(element.spaceId)) throw new DomainError("card_not_found");
    if (element.kind !== "sticky") throw new DomainError("not_editable");
    return { element, cardId: element.cardId ?? element.id };
  };
  const draftOf = (spaceId: string) => {
    const space = spaceOrBox(spaceId);
    const opened = space && openIn(space);
    if (!opened) throw new DomainError("card_not_found");
    return new SpaceDraft(opened.space, opened.elements, opened.revision, elements.topIndex(spaceId));
  };
  /** a draft's change as the domain's refusal */
  const drafting = (change: () => void) => {
    try {
      change();
    } catch (err) {
      if (err instanceof DraftError) throw new DomainError("invalid_change");
      throw err;
    }
  };
  /** thrown to undo the spaces already written when a later one conflicts */
  const conflicted = Symbol("conflicted");

  /** a save in `space` (undefined: missing, as `spaceId`'s); see CanvasService.save */
  const saveIn = (space: Space | undefined, spaceId: string, batch: SaveBatch): SaveResult => {
    const now = deps.now();
    return uow.run(() => {
      if (!space) throw new DomainError("space_not_found");
      // each board holds its own kind of elements; a mind map keeps its one centre (domain/board-kind, domain/mind-map)
      checkBoardKind(space.kind, batch);
      if (space.kind === "mindmap") checkMindSave(elements.mindRoots(spaceId), batch);
      if (space.kind === "loops") checkLoopSave(elements.diagramCharts(spaceId), batch);
      batch = withoutCardShapes(batch);
      const ids = [...batch.upserts.map((u) => u.id), ...batch.deletes];
      const stored = elements.storedVersions(ids);
      // a highlight's cards show the highlight, whatever the canvas sent (domain/highlight-card)
      // (and a new card naming its highlight is made that highlight's: the CLI's and the connector's)
      const quoted = [
        ...[...stored.values()].flatMap((s) => (s.kind === "quote" && s.cardId ? [s.cardId] : [])),
        ...batch.upserts.flatMap((u) => (u.kind === "quote" && !stored.has(u.id) ? highlightNamed(u) ?? [] : [])),
      ];
      const saved = planArticleCards(planPageCards(planBoardCards(planSave(spaceId, batch, stored), batch.atomic, spaceId, stored), batch.atomic, stored), batch.atomic, stored);
      const plan: QuotePlan = quoted.length === 0 && !batch.upserts.some((u) => u.kind === "quote")
        ? saved
        : planQuoteCards(saved, batch.atomic, stored, deps.quoteSources?.(quoted) ?? new Map(), elements.liveCopiesOf(quoted), spaceId);
      const restoredCards = plan.upserts.flatMap((u) => {
        const before = stored.get(u.input.id);
        return before?.deleted && before.cardId ? [before.cardId] : [];
      });
      const leaving = restoredCards.length > 0 ? copiesLeavingOnRestore(plan, stored, elements.liveCopiesOf(restoredCards)) : [];
      const shared = leaving.length === 0 ? stored
        : new Map([...stored].map(([id, s]) => [id, leaving.includes(id) ? { ...s, cardId: undefined } : s]));
      // the other copies of any shared card written, read before the save changes them
      const cardIds = plan.upserts.flatMap((u) => shared.get(u.input.id)?.cardId ?? []);
      const updates = cardIds.length > 0 ? planCopyUpdates(plan, shared, elements.copiesOf(cardIds)) : [];
      elements.apply(spaceId, plan, now);
      elements.setCard(leaving, null);
      for (const card of plan.newCards ?? []) elements.setCard([card.id], card.cardId);
      elements.applyCopyUpdates(updates, now);
      for (const id of spacesShowingUpdates(updates)) spaces.bumpCardRevision(id);
      if (changesCanvas(plan)) spaces.bumpRevision(spaceId);
      return { savedAt: now, versions: plan.versions, conflicts: plan.conflicts, revision: spaces.revision(spaceId)! };
    });
  };

  const service: CanvasService = {
    open(spaceId) {
      const space = spaces.get(spaceId);
      return space && openIn(space);
    },

    topIndex: (spaceId) => elements.topIndex(spaceId),

    save(spaceId, batch) {
      return saveIn(spaces.get(spaceId), spaceId, batch);
    },


    place(spaceId, fromId, center) {
      const now = deps.now();
      return uow.run(() => {
        const space = spaces.get(spaceId);
        if (!space) throw new DomainError("space_not_found");
        if (space.kind) throw new DomainError("wrong_board_kind");
        const source = elements.find(fromId);
        const copies = source?.cardId ? elements.copiesOf([source.cardId]) : [];
        const { cardId, sourceJoins } = planPlacement(source, copies, spaceId, deps.newId);
        const copy = buildCardCopy(source!, { existing: elements.listInSpace(spaceId), after: elements.topIndex(spaceId), ...(center ? { center } : {}) });
        if (sourceJoins) elements.setCard([source!.id], cardId);
        elements.addCopy(spaceId, copy, cardId, now);
        spaces.bumpRevision(spaceId);
        return { element: { ...copy, spaceId, version: 1, updatedAt: now, cardId }, revision: spaces.revision(spaceId)! };
      });
    },

    placeArticle(spaceId, articleId) {
      return uow.run(() => {
        const space = spaces.get(spaceId);
        if (!space) throw new DomainError("space_not_found");
        if (space.kind) throw new DomainError("wrong_board_kind");
        if (!deps.isArticle(articleId)) throw new DomainError("article_not_found");
        const existing = elements.listInSpace(spaceId);
        if (existing.some((e) => e.kind === "reading" && articleCardOf(e.data) === articleId)) throw new DomainError("already_in_space");
        const card = placeArticleCard(articleId, { existing, after: elements.topIndex(spaceId) });
        return { elementId: card.id, revision: saveIn(space, spaceId, { upserts: [card], deletes: [] }).revision };
      });
    },

    unshare(spaceId, elementId) {
      uow.run(() => {
        const element = elements.find(elementId);
        const copies = element?.cardId ? elements.copiesOf([element.cardId]) : [];
        elements.setCard(planUnshare(element, spaceId, copies), null);
      });
    },

    editCard(elementId, base, change) {
      const { element, cardId } = editable(elementId);
      const draft = draftOf(element.spaceId);
      drafting(() => {
        draft.expect(elementId, base);
        draft.update(elementId, change);
      });
      const result = saveIn(spaceOrBox(element.spaceId), element.spaceId, draft.batch());
      return { cardId, conflict: result.conflicts.length > 0 };
    },

    removeCard(elementId, base) {
      const { element, cardId } = editable(elementId);
      const copies = element.cardId ? elements.liveCopiesOf([element.cardId]) : [{ id: element.id, spaceId: element.spaceId }];
      const bySpace = new Map<string, string[]>();
      for (const c of copies) if (spaceOrBox(c.spaceId)) bySpace.set(c.spaceId, [...(bySpace.get(c.spaceId) ?? []), c.id]);
      try {
        uow.run(() => {
          for (const [spaceId, ids] of bySpace) {
            const draft = draftOf(spaceId);
            drafting(() => {
              if (ids.includes(elementId)) draft.expect(elementId, base);
              for (const id of ids) draft.delete(id);
            });
            if (saveIn(spaceOrBox(spaceId), spaceId, draft.batch()).conflicts.length > 0) throw conflicted;
          }
          // deleted from every board: a board in the trash that had it does not bring it back
          if (element.cardId) elements.keepCardGone(element.cardId);
        });
      } catch (err) {
        if (err === conflicted) return { cardId, conflict: true };
        throw err;
      }
      return { cardId, conflict: false };
    },

    createCard({ title, text }) {
      const cleanTitle = cleanCardTitle(title ?? "");
      if (!cleanTitle && !text.trim()) throw new DomainError("empty_card");
      return uow.run(() => {
        const box = spaces.cardBox() ?? spaces.addCardBox(deps.newId(), deps.now());
        const draft = draftOf(box.id);
        // one under the other: where they sit is never seen, but they do not pile up
        const lowest = Math.max(0, ...elements.listInSpace(box.id).map((e) => { const d = e.data as { y?: number; height?: number }; return (d.y ?? 0) + (d.height ?? 0); }));
        const id = draft.addCard("sticky", { text, ...(cleanTitle ? { title: cleanTitle } : {}), x: 0, y: lowest + 40 });
        const result = saveIn(box, box.id, draft.batch());
        if (result.conflicts.length > 0) throw new Error("card box changed while a card was made in it");
        const cardId = deps.newId();
        elements.setCard([id], cardId);
        return { elementId: id, cardId };
      });
    },
  };
  return service;
}
