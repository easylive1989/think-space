import type Database from "better-sqlite3";
import {
  articleExcerpt, cardTitle, elementLabel, isSpaceKind, type SpaceKind, extractLinks, highlightLabel, plainText, type ArticleSummary, type EbookFormat, type EbookSummary, type CardPlacement,
  type ElementKind, type ElementSummary, type HighlightSummary, type RelationsResult, type SpaceTargetSummary,
} from "@think/shared";
import { redactMentions, unseenSummary } from "../../domain/mention-policy";
import { copyInPlaceOf, placementsSeenBy } from "../../domain/shared-card";
import { CARD_BOX_KIND, NOT_CARD_BOX } from "../../domain/card-box";
import { canSeeArticle, canSeeEbook, canSeeHighlight, canSeeSpace, type Viewer } from "../../domain/viewer";
import { HIGHLIGHT_COLUMNS, toHighlight, type HighlightRow } from "./highlight-repository";
import { folderPath } from "../../domain/folder";
import { FOLDER_COLUMNS, toFolder, type FolderRow } from "./folder-repository";
type OkSummary = Extract<ElementSummary, { status: "ok" }>;

/** an article's links, for the reader's side panel (owner only) */
export interface ArticleRelations {
  article: ArticleSummary;
  mentions: ElementSummary[];
  mentionedBy: ElementSummary[];
}

/** a book's backlinks, for the reader's side panel (owner only) */
export interface EbookRelations {
  book: EbookSummary;
  /** what mentions the book, or any highlight of it (the cards of its highlights among them) */
  mentionedBy: ElementSummary[];
}

export interface RelationsReader {
  /**
   * one summary per requested id, in the same order; `excerpts`: an article's with its excerpt (what its 文章卡 shows,
   * so only the canvas's lookup asks for it), and a highlight's whole quote (an article draws it as a quote)
   */
  lookup(ids: string[], viewer: Viewer, opts?: { excerpts?: boolean }): ElementSummary[];
  /** owner only: spaces whose name contains q (other spaces first), then articles whose title contains it (newest
   * first), then books whose title contains it (read or added last first), then highlights whose quote, where or
   * source contains it (newest first), then mentionable elements whose text contains it (case-insensitive), current
   * space first, then newest (highlights' cards left out: their highlight is offered); an empty q offers no spaces,
   * articles, books or highlights */
  searchTargets(q: string, opts: { spaceId?: string; limit: number }): OkSummary[];
  /** undefined when the element itself is missing, deleted, or not visible to the viewer */
  relations(id: string, viewer: Viewer): RelationsResult | undefined;
  /** elements mentioning the space; undefined when the space is missing, deleted, or not visible to the viewer */
  mentionedBy(spaceId: string, viewer: Viewer): ElementSummary[] | undefined;
  /** text with mentions of targets the viewer may not see rewritten to [[id|]] */
  redactForViewer(text: string, viewer: Viewer): string;
  /** owner only; undefined for a missing or deleted article */
  articleRelations(id: string): ArticleRelations | undefined;
  /** owner only; undefined for a missing or deleted book */
  ebookRelations(id: string): EbookRelations | undefined;
}

interface SpaceRow { id: string; name: string; cover_file_id: string | null; kind: string | null }
interface ArticleRow { id: string; title: string; folder_id: string | null; body: string; format: string | null; summary: string | null }
/** a live book */
interface EbookRow { id: string; title: string; format: EbookFormat }

/** what a mention can point at; `asId`: a deleted copy of a shared card that this live copy stands in for */
type Target =
  | { kind: "element"; row: Row; asId?: string } | { kind: "space"; row: SpaceRow } | { kind: "article"; row: ArticleRow }
  | { kind: "book"; row: EbookRow } | { kind: "highlight"; row: HighlightRow };

const ARTICLES_MAX = 5;
const BOOKS_MAX = 5;
const HIGHLIGHTS_MAX = 5;
/** how much of its quote a highlight's summary carries */
const QUOTE_EXCERPT = 80;

const SPACES_MAX = 5;

/** the kind of board a summary is on (absent: a free board) */
const boardKindOf = (kind: string | null): { boardKind?: SpaceKind } => (isSpaceKind(kind) ? { boardKind: kind } : {});

interface Row {
  id: string; kind: ElementKind; text: string; data: string; space_id: string; space_name: string;
  card_id: string | null; space_kind: string | null;
}

/** a sticky note with a title of its own (customData.title) */
const TITLED = `(e.kind = 'sticky' AND trim(coalesce(json_extract(e.data, '$.customData.title'), '')) != '')`;

/** an element's stored drawing, or nothing when it does not read */
function parsed(data: string): unknown {
  try { return JSON.parse(data); } catch { return undefined; }
}

const LIVE = `
  SELECT e.id, e.kind, e.text, e.data, e.space_id, s.name AS space_name, e.card_id, s.kind AS space_kind
  FROM elements e JOIN spaces s ON s.id = e.space_id
  WHERE e.deleted = 0 AND s.deleted = 0`;

/** how many rows the [[ candidates read for each one offered: copies of one card count once */
const COPIES_READ = 4;

export function createRelationsReader(db: Database.Database): RelationsReader {
  const one = db.prepare<[string], Row>(`${LIVE} AND e.id = ?`);
  const oneSpace = db.prepare<[string], SpaceRow>(`SELECT id, name, cover_file_id, kind FROM spaces WHERE id = ? AND deleted = 0 AND ${NOT_CARD_BOX}`);
  const oneArticle = db.prepare<[string], ArticleRow>("SELECT id, title, folder_id, body, format, summary FROM articles WHERE id = ? AND deleted = 0 AND inbox_since IS NULL");
  const oneBook = db.prepare<[string], EbookRow>("SELECT id, title, format FROM books WHERE id = ? AND deleted = 0");
  const oneHighlight = db.prepare<[string], HighlightRow>(`SELECT ${HIGHLIGHT_COLUMNS} FROM highlights WHERE id = ? AND deleted = 0`);
  const highlightsOf = db.prepare<[string], string>(
    "SELECT id FROM highlights WHERE doc_id = ? AND deleted = 0 ORDER BY created_at, rowid").pluck();
  // what a highlight is from, live or deleted (a deleted one names it 已刪除)
  const ebookOf = db.prepare<[string], { title: string; format: EbookFormat; deleted: number }>("SELECT title, format, deleted FROM books WHERE id = ?");
  const articleOf = db.prepare<[string], { title: string; deleted: number }>("SELECT title, deleted FROM articles WHERE id = ? AND inbox_since IS NULL");
  // what mentions it: live elements and live articles (an element in a deleted space reads as deleted when looked up)
  const mentioning = db.prepare<[string], string>(`
    SELECT DISTINCT l.from_id FROM element_links l
    WHERE l.to_id = ? AND l.type = 'mention'
      AND (EXISTS (SELECT 1 FROM elements e WHERE e.id = l.from_id AND e.deleted = 0)
        OR EXISTS (SELECT 1 FROM articles a WHERE a.id = l.from_id AND a.deleted = 0 AND a.inbox_since IS NULL))
    ORDER BY l.from_id`).pluck();
  const liveFolders = db.prepare<[], FolderRow>(`SELECT ${FOLDER_COLUMNS} FROM folders WHERE deleted = 0`);
  // shared cards (domain/shared-card): a card's live copies, the first one made first; what a gone copy was
  const liveCopies = db.prepare<[string], Row>(`${LIVE} AND e.card_id = ? ORDER BY e.rowid`);
  const goneCopy = db.prepare<[string], { card_id: string }>(`
    SELECT e.card_id FROM elements e WHERE e.id = ? AND e.card_id IS NOT NULL`);
  const cardOf = db.prepare<[string], { card_id: string | null; made: number }>(
    "SELECT card_id, rowid AS made FROM elements WHERE id = ?");
  const copiesOf = db.prepare<[string], string>("SELECT id FROM elements WHERE card_id = ? ORDER BY rowid").pluck();

  
  /** an element is as visible as its space; an article visitors see when public; books are the owner's alone */
  const visible = (t: Target | undefined, viewer: Viewer): t is Target => {
    if (!t) return false;
    if (t.kind === "article") return canSeeArticle(viewer);
    if (t.kind === "book") return canSeeEbook(viewer);
    if (t.kind === "highlight") return canSeeHighlight(viewer);
    return canSeeSpace(viewer);
  };

  /**
   * a mention's target: an element, else a copy standing in for a deleted copy of a shared card, else a whole space,
   * else an article, else a book, else a highlight (an old passage of a book is one; ids never collide: spaces,
   * articles, books and highlights have UUIDs)
   */
  const target = (id: string, viewer: Viewer): Target | undefined => {
    const el = one.get(id);
    if (el) return { kind: "element", row: el };
    const gone = goneCopy.get(id);
    if (gone) {
      const stand = copyInPlaceOf(viewer, liveCopies.all(gone.card_id));
      return stand && { kind: "element", row: stand, asId: id };
    }
    const space = oneSpace.get(id);
    if (space) return { kind: "space", row: space };
    const article = oneArticle.get(id);
    if (article) return { kind: "article", row: article };
    const book = oneBook.get(id);
    if (book) return { kind: "book", row: book };
    const highlight = oneHighlight.get(id);
    return highlight && { kind: "highlight", row: highlight };
  };

  const redact = (text: string, viewer: Viewer) => redactMentions(text, viewer, (id) => visible(target(id, viewer), viewer));

  /** the copies of a shared card the viewer can see */
  const placementsOf = (cardId: string, viewer: Viewer): CardPlacement[] =>
    liveCopies.all(cardId).filter((r) => canSeeSpace(viewer) && r.space_kind !== CARD_BOX_KIND).map((r) => ({ id: r.id, spaceId: r.space_id, spaceName: r.space_name }));

  /** the ids, deleted copies too, whose mentions are mentions of the card: to a visitor none (they see no space) */
  const mentionableCopies = (cardId: string, viewer: Viewer): string[] => (canSeeSpace(viewer) ? copiesOf.all(cardId) : []);

  /** a shared card's copy to offer while writing [[: this space's, else the one found */
  const copyToOffer = (found: Row, spaceId: string | undefined): Row => {
    if (!found.card_id || found.space_id === spaceId) return found;
    const copies = liveCopies.all(found.card_id);
    return copies.find((r) => r.space_id === spaceId) ?? found;
  };

  /** folder paths of one answer, read once for all of its articles */
  const pathsOf = () => {
    let folders: Map<string, ReturnType<typeof toFolder>> | undefined;
    return (folderId: string | null) => {
      folders ??= new Map(liveFolders.all().map((r) => [r.id, toFolder(r)]));
      return folderPath(folderId ?? undefined, folders);
    };
  };

  /** a visitor is not told the folders (the reading area is the owner's) */
  const articleOk = (r: ArticleRow, path: (folderId: string | null) => string, viewer: Viewer = "owner"): ArticleSummary =>
    ({ status: "ok", id: r.id, kind: "article", label: r.title, folderPath: viewer === "owner" ? path(r.folder_id) : "" });
  /**
   * an article looked up for a canvas (its 文章卡 draws from this): with its excerpt, which a visitor gets from its words with the
   * labels of mentions they cannot see taken out, as they read the article itself
   */
  const articleLooked = (r: ArticleRow, path: (folderId: string | null) => string, viewer: Viewer): ArticleSummary => {
    const body = viewer === "owner" ? r.body : redact(r.body, viewer);
    const summary = r.summary && viewer !== "owner" ? redact(r.summary, viewer) : r.summary;
    const excerpt = articleExcerpt({ summary, body, format: r.format });
    return { ...articleOk(r, path, viewer), ...(excerpt ? { excerpt } : {}) };
  };

  /** a titled sticky note among the [[ candidates: the start of its text goes under its title (owner only) */
  const withExcerpt = (summary: SpaceTargetSummary, r: Row): SpaceTargetSummary => {
    if (r.kind !== "sticky" || !cardTitle({ kind: r.kind, data: parsed(r.data) })) return summary;
    const line = elementLabel({ kind: r.kind, text: plainText(r.text) });
    return r.text.trim() ? { ...summary, excerpt: line } : summary;
  };

  // the label comes from the text, so a visitor's label must be built from redacted text
  const toOk = (r: Row, viewer: Viewer, asId?: string): SpaceTargetSummary => {
    // a card in no board: its place is not named (the card box is no board, domain/card-box)
    const inBox = r.space_kind === CARD_BOX_KIND;
    const summary: SpaceTargetSummary = {
      status: "ok", id: asId ?? r.id, spaceId: r.space_id, spaceName: inBox ? "" : r.space_name, kind: r.kind,
      label: elementLabel({ kind: r.kind, text: plainText(redact(r.text, viewer)), data: r.kind === "sticky" ? parsed(r.data) : undefined }), ...boardKindOf(r.space_kind),
    };
    const cardId = r.card_id;
    // a copy standing in for the deleted one mentioned (asId) is the one the mention opens
    const standIn = asId ? { id: r.id, spaceId: r.space_id, spaceName: r.space_name } : undefined;
    const placements = cardId ? placementsSeenBy(viewer, () => placementsOf(cardId, viewer), standIn) : [];
    return placements.length >= 2 || asId || inBox ? { ...summary, placements } : summary;
  };

  const bookOk = (r: EbookRow): EbookSummary => ({ status: "ok", id: r.id, kind: "book", bookId: r.id, format: r.format, label: r.title });

  /** a highlight, to the owner: named by what it is from, which it opens at while that is there; and its cards */
  const highlightOk = (r: HighlightRow, whole = false): HighlightSummary => {
    const h = toHighlight(r);
    const book = h.doc?.kind === "book" ? ebookOf.get(h.doc.id) : undefined;
    const article = h.doc?.kind === "article" ? articleOf.get(h.doc.id) : undefined;
    const from = book ?? article;
    const live = !!from && from.deleted === 0;
    const doc: HighlightSummary["doc"] = !h.doc || !live ? undefined
      : h.doc.kind === "book" ? { kind: "book", id: h.doc.id, format: book!.format, at: !!h.locator }
        : { kind: "article", id: h.doc.id, at: !!h.locator };
    const quote = Array.from(h.quote.replace(/\s+/g, " ").trim());
    return {
      status: "ok", id: h.id, kind: "highlight", color: h.color,
      label: highlightLabel(h, from && { title: from.title, deleted: from.deleted === 1 }),
      quote: quote.length > QUOTE_EXCERPT ? `${quote.slice(0, QUOTE_EXCERPT).join("")}…` : quote.join(""),
      ...(whole ? { text: h.quote } : {}),
      ...(doc ? { doc } : {}), placements: placementsOf(h.id, "owner"),
    };
  };

  const spaceOk = (r: SpaceRow): SpaceTargetSummary => ({
    status: "ok", id: r.id, spaceId: r.id, spaceName: r.name, kind: "space", label: r.name, ...(r.cover_file_id ? { coverFileId: r.cover_file_id } : {}),
    ...boardKindOf(r.kind),
  });

  const summarize = (
    id: string, t: Target | undefined, viewer: Viewer, path: (folderId: string | null) => string, excerpts = false,
  ): ElementSummary => {
    if (!visible(t, viewer)) return unseenSummary(viewer, id);
    if (t.kind === "element") return toOk(t.row, viewer, t.asId);
    if (t.kind === "book") return bookOk(t.row);
    if (t.kind === "highlight") return highlightOk(t.row, excerpts);
    return t.kind === "space" ? spaceOk(t.row) : excerpts ? articleLooked(t.row, path, viewer) : articleOk(t.row, path, viewer);
  };

  const lookup = (ids: string[], viewer: Viewer, opts?: { excerpts?: boolean }) => {
    const path = pathsOf();
    return ids.map((id) => summarize(id, target(id, viewer), viewer, path, opts?.excerpts));
  };

  /**
   * what mentions any of the ids (live elements and articles, by id); a shared card mentioning from several spaces
   * counts once, as its first copy the viewer can see when there is one
   */
  const mentionsOf = (ids: string[], viewer: Viewer): ElementSummary[] => {
    const from = [...new Set(ids.flatMap((id) => mentioning.all(id)))].sort();
    const summaries = lookup(from, viewer);
    const byCard = new Map<string, { summary: ElementSummary; made: number }>();
    from.forEach((id, i) => {
      const card = cardOf.get(id);
      const key = card?.card_id ?? id;
      const next = { summary: summaries[i]!, made: card?.made ?? 0 };
      const prev = byCard.get(key);
      const better = !prev
        || (prev.summary.status !== "ok" && next.summary.status === "ok")
        || (prev.summary.status === next.summary.status && next.made < prev.made);
      if (better) byCard.set(key, next);
    });
    return [...byCard.values()].map((c) => c.summary);
  };

  return {
    lookup,

    searchTargets(q, { spaceId, limit }) {
      const pattern = `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const spaces = q === "" ? [] : db.prepare<[string, string, number], SpaceRow>(`
          SELECT id, name, cover_file_id, kind FROM spaces WHERE deleted = 0 AND ${NOT_CARD_BOX} AND lower(name) LIKE ? ESCAPE '\\'
          ORDER BY (id = ?), updated_at DESC, id
          LIMIT ?`).all(pattern, spaceId ?? "", Math.min(SPACES_MAX, limit)).map(spaceOk);
      const path = pathsOf();
      const articles = q === "" ? [] : db.prepare<[string, number], ArticleRow>(`
          SELECT id, title, folder_id, body, format, summary FROM articles WHERE deleted = 0 AND inbox_since IS NULL AND lower(title) LIKE ? ESCAPE '\\'
          ORDER BY updated_at DESC, id
          LIMIT ?`).all(pattern, Math.min(ARTICLES_MAX, limit - spaces.length)).map((r) => articleOk(r, path));
      const books = q === "" ? [] : db.prepare<[string, number], EbookRow>(`
          SELECT id, title, format FROM books WHERE deleted = 0 AND lower(title) LIKE ? ESCAPE '\\'
          ORDER BY COALESCE(read_at, created_at) DESC, rowid DESC
          LIMIT ?`).all(pattern, Math.max(0, Math.min(BOOKS_MAX, limit - spaces.length - articles.length))).map(bookOk);
      const highlights = q === "" ? [] : db.prepare<[string, string, string, number], HighlightRow>(`
          SELECT ${HIGHLIGHT_COLUMNS} FROM highlights WHERE deleted = 0
            AND (lower(quote) LIKE ? ESCAPE '\\' OR lower(coalesce(location_label, '')) LIKE ? ESCAPE '\\'
              OR lower(coalesce(source, '')) LIKE ? ESCAPE '\\')
          ORDER BY created_at DESC, rowid DESC
          LIMIT ?`).all(pattern, pattern, pattern,
        Math.max(0, Math.min(HIGHLIGHTS_MAX, limit - spaces.length - articles.length - books.length))).map((r) => highlightOk(r));
      // native Excalidraw elements (shapes, text, frames) are never offered; nor are textless ones that only read as
      // 未命名…, nor highlights' cards (their highlight is), nor board cards (their space is), nor article cards (their article is),
      // nor embeds (not cards since 2026-12-10: a web page's title, not a thought to mention)
      const room = limit - spaces.length - articles.length - books.length - highlights.length;
      const rows = db.prepare<[string, string, string, number], Row>(`${LIVE}
          AND e.kind NOT IN ('shape', 'frame', 'quote', 'board', 'reading', 'link', 'chart', 'embed')
          AND (trim(e.text) != '' OR ${TITLED})
          AND (lower(e.text) LIKE ? ESCAPE '\\' OR (${TITLED} AND lower(json_extract(e.data, '$.customData.title')) LIKE ? ESCAPE '\\'))
          ORDER BY (e.space_id = ?) DESC, e.updated_at DESC, e.id
          LIMIT ?`).all(pattern, pattern, spaceId ?? "", Math.max(0, room) * COPIES_READ);
      // a shared card once, where its first copy found ranks, as the copy to mention (copyToOffer)
      const cards = new Set<string>();
      const elements = rows.filter((r) => {
        const key = r.card_id ?? r.id;
        if (cards.has(key)) return false;
        cards.add(key);
        return true;
      }).slice(0, Math.max(0, room)).map((r) => withExcerpt(toOk(copyToOffer(r, spaceId), "owner"), r));
      return [...spaces, ...articles, ...books, ...highlights, ...elements];
    },

    relations(id, viewer) {
      const row = one.get(id);
      const element = row ? summarize(id, { kind: "element", row }, viewer, pathsOf()) : undefined;
      if (!row || element?.status !== "ok") return undefined;

      // mentions come from the text so they keep their order
      const mentionIds = extractLinks({ kind: row.kind, text: row.text, data: {} }).map((l) => l.to);
      // a mention of any copy of a shared card, deleted ones too, is a mention of the card
      const mentionedBy = mentionsOf(row.card_id ? mentionableCopies(row.card_id, viewer) : [id], viewer);
      const arrowEnds = db.prepare<[string, string], string>(`
        SELECT DISTINCT other.to_id FROM element_links mine
        JOIN elements a ON a.id = mine.from_id AND a.deleted = 0
        JOIN element_links other ON other.from_id = mine.from_id AND other.type = 'arrow'
        WHERE mine.to_id = ? AND mine.type = 'arrow' AND other.to_id != ? ORDER BY other.to_id`).pluck().all(id, id);

      return {
        element,
        mentions: lookup(mentionIds, viewer),
        mentionedBy,
        arrows: lookup(arrowEnds, viewer),
      };
    },

    mentionedBy(spaceId, viewer) {
      const space = oneSpace.get(spaceId);
      if (!space || !visible({ kind: "space", row: space }, viewer)) return undefined;
      return mentionsOf([spaceId], viewer);
    },

    redactForViewer: redact,

    articleRelations(id) {
      const row = oneArticle.get(id);
      if (!row) return undefined;
      // an HTML page (or a PDF) mentions nothing: [[…]] in it is only text
      const mentionIds = row.format === "html" || row.format === "pdf" ? [] : extractLinks({ text: row.body, data: null }).map((l) => l.to);
      return {
        article: articleOk(row, pathsOf()),
        mentions: lookup(mentionIds, "owner"),
        // a highlight of it is mentioned by its cards, and maybe by other cards too
        mentionedBy: mentionsOf([id, ...highlightsOf.all(id)], "owner"),
      };
    },

    ebookRelations(id) {
      const row = oneBook.get(id);
      if (!row) return undefined;
      return { book: bookOk(row), mentionedBy: mentionsOf([id, ...highlightsOf.all(id)], "owner") };
    },
  };
}
