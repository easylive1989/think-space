import {
  buildHighlightCard, highlightLabel, quoteMarkdown, type HighlightChange, type HighlightInput, type HighlightItem,
} from "@think/shared";
import { appendToArticle, type Article } from "../domain/article";
import { DomainError } from "../domain/errors";
import { createHighlight, editHighlight, type DocLookup, type Highlight } from "../domain/highlight";
import { planQuoteCardRewrites, type QuoteCardSource } from "../domain/highlight-card";
import type { ArticleRepository, ElementRepository, HighlightDocReader, HighlightRepository, SpaceRepository } from "../domain/repositories";
import { spacesShowingUpdates } from "../domain/shared-card";
import type { PlacedCard } from "./canvas-service";
import type { UnitOfWork } from "./unit-of-work";

/** a highlight changed, or the newer one that refused the change */
type HighlightEditResult = { ok: true; item: HighlightItem } | { ok: false; conflict: HighlightItem };

/** the cards taken away with a highlight, and their spaces' revisions after that */
interface RemovedHighlight { removed: { spaceId: string; elementId: string; revision: number }[] }

/**
 * Use cases of highlights (畫線): made in a reader or typed in by hand, put into spaces as cards that always show the
 * highlight as it is (domain/highlight-card). The owner's alone: the HTTP layer answers everyone else with the same 401.
 */
export interface HighlightService {
  /** a book's or article's highlights, the first made first */
  list(docId: string): HighlightItem[];
  /** the newest first */
  recent(limit: number): HighlightItem[];
  /** these highlights as listed, in this order; ids not found are left out */
  items(ids: readonly string[]): HighlightItem[];
  /** undefined when missing or deleted */
  get(id: string): HighlightItem | undefined;
  /** throws DomainError "invalid_highlight", "doc_not_found" or "locator_mismatch" */
  create(input: HighlightInput): HighlightItem;
  /** several at once: all of them, or (throwing as create does) none */
  createMany(inputs: readonly HighlightInput[]): HighlightItem[];
  /**
   * every card changes with it, and their spaces are told (card_revision). Undefined for a missing highlight; throws
   * DomainError "highlight_locked" for anything but a colour on one made in a reader, else as create does.
   */
  edit(id: string, change: HighlightChange): HighlightEditResult | undefined;
  /** its cards are deleted with it; undefined when missing or already deleted */
  remove(id: string): RemovedHighlight | undefined;
  /**
   * a card of it in the space, centred on `center`, else right of what is there. Throws DomainError "space_not_found",
   * "highlight_not_found" or "already_in_space" (a space shows a highlight once).
   */
  place(spaceId: string, highlightId: string, center?: { x: number; y: number }): PlacedCard;
  /**
   * 送到文章: the highlight as a blockquote (its words, then its source as a mention of it) at the end of an article in
   * 文件, made on what the article holds now (what it held is kept as a version, written by "other"). Throws
   * DomainError "article_not_found", "highlight_not_found", "html_article", "pdf_article" or "too_long".
   */
  putInArticle(articleId: string, highlightId: string): Article;
}

/** names highlights by what they are from (live or deleted), and tells the rules which books and articles are there */
export function createHighlightNaming(docs: HighlightDocReader) {
  const docOf: DocLookup = (doc) => {
    const found = docs.find(doc);
    if (!found || found.deleted) return undefined;
    return doc.kind === "book" ? { kind: "book", format: found.format! } : { kind: "article", pdf: found.format === "pdf" };
  };
  const label = (h: Highlight) => highlightLabel(h, h.doc ? docs.find(h.doc) : undefined);
  /** what a highlight's cards show */
  const source = (h: Highlight): QuoteCardSource => ({ highlight: h, label: label(h) });
  return { docOf, label, source };
}

export function createHighlightService(deps: {
  uow: UnitOfWork;
  highlights: HighlightRepository;
  docs: HighlightDocReader;
  elements: ElementRepository;
  spaces: SpaceRepository;
  /** the articles of 文件, which 送到文章 adds to */
  articles: ArticleRepository;
  now: () => number;
  newId: () => string;
}): HighlightService {
  const { uow, highlights, docs, elements, spaces, articles } = deps;
  const naming = createHighlightNaming(docs);

  const itemsOf = (list: readonly Highlight[]): HighlightItem[] => {
    const byHighlight = new Map<string, HighlightItem["placements"]>();
    const names = new Map<string, string | undefined>();
    const spaceName = (id: string) => {
      if (!names.has(id)) names.set(id, spaces.get(id)?.name);
      return names.get(id);
    };
    for (const copy of elements.liveCopiesOf(list.map((h) => h.id))) {
      const name = spaceName(copy.spaceId);
      if (name === undefined) continue;
      byHighlight.set(copy.cardId, [...(byHighlight.get(copy.cardId) ?? []), { id: copy.id, spaceId: copy.spaceId, spaceName: name }]);
    }
    return list.map((h) => {
      const found = h.doc ? docs.find(h.doc) : undefined;
      const doc: HighlightItem["doc"] = !h.doc || !found ? undefined
        : h.doc.kind === "book"
          ? { kind: "book", id: h.doc.id, title: found.title, format: found.format!, ...(found.deleted ? { deleted: true as const } : {}) }
          : { kind: "article", id: h.doc.id, title: found.title, ...(found.deleted ? { deleted: true as const } : {}) };
      return { highlight: h, label: highlightLabel(h, found), ...(doc ? { doc } : {}), placements: byHighlight.get(h.id) ?? [] };
    });
  };
  const itemOf = (h: Highlight) => itemsOf([h])[0]!;

  return {
    list: (docId) => itemsOf(highlights.listForDoc(docId)),
    recent: (limit) => itemsOf(highlights.recent(limit)),
    items(ids) {
      const found = highlights.getMany(ids);
      return itemsOf(ids.flatMap((id) => found.get(id) ?? []));
    },
    get(id) {
      const h = highlights.get(id);
      return h && itemOf(h);
    },

    create(input) {
      const now = deps.now();
      return uow.run(() => {
        const h = createHighlight(deps.newId(), input, naming.docOf, now);
        highlights.add(h);
        return itemOf(h);
      });
    },

    createMany(inputs) {
      const now = deps.now();
      return uow.run(() => {
        const made = inputs.map((input) => createHighlight(deps.newId(), input, naming.docOf, now));
        for (const h of made) highlights.add(h);
        return itemsOf(made);
      });
    },

    edit(id, change) {
      const now = deps.now();
      return uow.run(() => {
        const current = highlights.get(id);
        if (!current) return undefined;
        const result = editHighlight(current, change, naming.docOf, now);
        if (!result.ok) return { ok: false, conflict: itemOf(result.conflict) };
        if (result.highlight !== current) {
          highlights.save(result.highlight);
          const updates = planQuoteCardRewrites(elements.copiesOf([id]), naming.source(result.highlight), now);
          elements.applyCopyUpdates(updates, now);
          for (const spaceId of spacesShowingUpdates(updates)) spaces.bumpCardRevision(spaceId);
        }
        return { ok: true, item: itemOf(result.highlight) };
      });
    },

    remove(id) {
      const now = deps.now();
      return uow.run(() => {
        if (!highlights.remove(id, now)) return undefined;
        const cards = elements.liveCopiesOf([id]);
        elements.removeEach(cards, now);
        const touched = [...new Set(cards.map((c) => c.spaceId))];
        for (const spaceId of touched) spaces.bumpRevision(spaceId);
        return { removed: cards.map((c) => ({ spaceId: c.spaceId, elementId: c.id, revision: spaces.revision(c.spaceId)! })) };
      });
    },

    putInArticle(articleId, highlightId) {
      const now = deps.now();
      return uow.run(() => {
        const article = articles.get(articleId);
        if (!article) throw new DomainError("article_not_found");
        const h = highlights.get(highlightId);
        if (!h) throw new DomainError("highlight_not_found");
        const next = appendToArticle(article, quoteMarkdown(h, naming.label(h)), now);
        articles.save(next, "other");
        return next;
      });
    },

    place(spaceId, highlightId, center) {
      const now = deps.now();
      return uow.run(() => {
        const space = spaces.get(spaceId);
        if (!space) throw new DomainError("space_not_found");
        // a highlight's card is drawn on a free board; a diagram board holds only its own nodes
        if (space.kind) throw new DomainError("wrong_board_kind");
        const h = highlights.get(highlightId);
        if (!h) throw new DomainError("highlight_not_found");
        if (elements.liveCopiesOf([h.id]).some((c) => c.spaceId === spaceId)) throw new DomainError("already_in_space");
        const card = buildHighlightCard(h, naming.label(h), {
          existing: elements.listInSpace(spaceId), after: elements.topIndex(spaceId), ...(center ? { center } : {}),
        });
        elements.addCopy(spaceId, card, h.id, now);
        spaces.bumpRevision(spaceId);
        return { element: { ...card, spaceId, version: 1, updatedAt: now, cardId: h.id }, revision: spaces.revision(spaceId)! };
      });
    },
  };
}
