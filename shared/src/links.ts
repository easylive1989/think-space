import { markdownLines } from "./markdown-text";
import type { EbookFormat, ElementInput, ElementKind, HighlightColor, HighlightDoc, HighlightRecord, SpaceKind } from "./model";

/**
 * `[[<id>|<label>]]`; the label is a snapshot, the id is what counts.
 * Anything returning element text to visitors must pass it through the server's redactForViewer,
 * which empties labels of mentions they may not see: `[[<id>|]]`.
 */
// inside a markdown table cell the separator is written \| (a bare | would end the cell)
// a label ends where another mention begins, so text full of ones never closed takes linear time
export const MENTION_RE = /\[\[([A-Za-z0-9_-]{1,64})\\?\|([^\][]*(?:\[(?!\[)[^\][]*)*)\]\]/g;

/** text with each mention read as its name, as people see it */
export const mentionsAsNames = (text: string) => text.replace(MENTION_RE, (_, _id: string, label: string) => label);

/**
 * a label that cannot break the mention syntax: brackets and `|` become full-width (both brackets, so it still reads
 * well), and so does `}}`, which would end a colored span the mention sits in
 */
export const safeMentionLabel = (label: string) =>
  label.replace(/\[/g, "［").replace(/\]/g, "］").replace(/\|/g, "｜").replace(/\}\}/g, "｝｝");

/**
 * text that must read as itself: a zero-width space between brackets keeps [[…]] and {{…}} from being mentions or
 * colours, and one in `=={` keeps it from being a background (文字底色)
 */
export const literalText = (text: string) =>
  text.replace(/\[(?=\[)/g, "[\u200b").replace(/\{(?=\{)/g, "{\u200b").replace(/=(?==\{)/g, "=\u200b");
/** text literalText would change */
export const LITERAL_MARKUP = /\[\[|\{\{|==\{/;
/** words kept with literalText as they were typed: the zero-width spaces taken out */
export const unescapeLiteral = (text: string) => text.replace(/\u200b/g, "");

export type LinkType = "mention" | "arrow";
export interface Link { to: string; type: LinkType }

/** mentions from text (in order, deduplicated), then both bound ends of an arrow */
export function extractLinks(el: Pick<ElementInput, "text" | "data"> & { kind?: ElementKind }): Link[] {
  const links: Link[] = [];
  const seen = new Set<string>();
  for (const m of el.text.matchAll(MENTION_RE)) {
    if (seen.has(m[1]!)) continue;
    seen.add(m[1]!);
    links.push({ to: m[1]!, type: "mention" });
  }
  const data = el.data as { type?: string; startBinding?: { elementId?: string } | null; endBinding?: { elementId?: string } | null } | null;
  if (data?.type === "arrow") {
    for (const binding of [data.startBinding, data.endBinding]) {
      if (binding?.elementId) links.push({ to: binding.elementId, type: "arrow" });
    }
  }
  return links;
}

const UNTITLED: Partial<Record<ElementKind, string>> = { image: "未命名圖片", frame: "未命名框" };

const firstLine = (lines: Iterable<string>) => {
  for (const l of lines) if (l.trim()) return l.trim();
  return undefined;
};

/** how long a sticky note's title (customData.title) may be, in characters */
export const CARD_TITLE_MAX = 100;

/** a title as stored: one line, its ends trimmed, at most CARD_TITLE_MAX characters; "" for none */
export function cleanCardTitle(title: unknown): string {
  if (typeof title !== "string") return "";
  return Array.from(title.replace(/[\r\n\t]+/g, " ").trim()).slice(0, CARD_TITLE_MAX).join("").trim();
}

/**
 * a sticky note's title (2026-12-10): plain text of its own, apart from its text; undefined without one. Only a
 * sticky note has one: anything else's customData.title (an embed's, an image's) is not this.
 */
export function cardTitle(el: { kind: string; data?: unknown }): string | undefined {
  if (el.kind !== "sticky") return undefined;
  const custom = (el.data as { customData?: { title?: unknown } } | null | undefined)?.customData;
  return cleanCardTitle(custom?.title) || undefined;
}

/** a sticky note's title and text as one text, for search and for anything that reads a card as plain text */
export function cardFullText(el: { kind: string; text: string; data?: unknown }): string {
  const title = cardTitle(el);
  // the title is plain text: brackets in it are never a mention or a colour
  const plain = title && literalText(title);
  return plain ? (el.text.trim() ? `${plain}\n${el.text}` : plain) : el.text;
}

/**
 * a sticky note's title when it has one; else the first non-empty line, at most 100 characters; words for untitled
 * images and frames, `[kind]` for the rest
 */
export function elementLabel(el: Pick<ElementInput, "kind" | "text"> & { data?: unknown }): string {
  // a board card's text is only a nameless mention of its space: it is named for what it is
  if (el.kind === "board") return "白板卡";
  if (el.kind === "reading") return "文章卡";
  const title = cardTitle(el);
  if (title) return title;
  // a sticky note is markdown (docs/adr/0128): named by the words it shows, or as written when it shows none (`---`)
  const line = (el.kind === "sticky" ? firstLine(markdownLines(el.text)) : undefined) ?? firstLine(el.text.split("\n"));
  return line ? Array.from(line).slice(0, 100).join("") : (UNTITLED[el.kind] ?? `[${el.kind}]`);
}

/**
 * a mention points at an element, a whole space (whose id is then both id and spaceId), an article, a book, or a
 * highlight (畫線; an old passage of a book is one)
 */
export type TargetKind = ElementKind | "space" | "article" | "book" | "highlight";

/** one space's copy of a shared card */
export interface CardPlacement { id: string; spaceId: string; spaceName: string }

/** an element or a whole space: something that opens on a canvas */
export interface SpaceTargetSummary {
  status: "ok"; id: string; spaceId: string; spaceName: string; kind: ElementKind | "space"; label: string;
  /**
   * a shared card, to the owner: its copies, the first one made first; present when there are two or more, or when
   * `id` is a deleted copy that one of them stands in for (spaceId is then that copy's space). A visitor is only ever
   * given that stand-in copy (domain/shared-card placementsSeenBy).
   */
  placements?: CardPlacement[];
  /** a space (kind "space") with an uploaded cover: that file, as its 白板卡 shows it */
  coverFileId?: string;
  /** the kind of board it is on (its own, for a space); absent: a free board (自由白板) */
  boardKind?: SpaceKind;
  /** a sticky note with a title, in the [[ candidates only: the start of its text, under its title */
  excerpt?: string;
}

/** where a summary opens from `currentSpaceId`: a shared card's copy in that space if it has one, else its first copy */
export function openTarget(s: SpaceTargetSummary, currentSpaceId?: string): { spaceId: string; elementId?: string } {
  if (s.kind === "space") return { spaceId: s.spaceId };
  const copy = s.placements?.find((p) => p.spaceId === currentSpaceId) ?? s.placements?.[0];
  return copy ? { spaceId: copy.spaceId, elementId: copy.id } : { spaceId: s.spaceId, elementId: s.id };
}

/** an article (or note) in the reading area; only the owner ever gets one */
export interface ArticleSummary {
  status: "ok"; id: string; kind: "article"; label: string;
  /** its folders from the top, joined with " / "; "" when it is in none (and always to a visitor) */
  folderPath: string;
  /** looked up (not searched nor offered): its summary, else the start of its words, as its 文章卡 shows it */
  excerpt?: string;
}


/** a book in the 書庫; only the owner ever gets one. `id` and `bookId` are the book's */
export interface EbookSummary {
  status: "ok"; id: string; kind: "book"; bookId: string; format: EbookFormat;
  /** the book's name as it is now */
  label: string;
}

/**
 * How a mention of a passage reads: its book's name, and where in it. A page reads as "書名 p.12"; anything else (an
 * EPUB chapter) is set apart with a dot.
 */
export function passageLabel(bookTitle: string, where: string): string {
  if (!where) return bookTitle;
  return /^p\.\s?\d/.test(where) ? `${bookTitle} ${where}` : `${bookTitle} · ${where}`;
}

/**
 * A highlight (畫線), to the owner. `id` is the highlight's (an old passage's id is its highlight's). `doc`: what it is
 * from, while that is there (`at`: it has a place there to open at); `placements`: its cards in spaces, the first one
 * made first.
 */
export interface HighlightSummary {
  status: "ok"; id: string; kind: "highlight"; label: string; color: HighlightColor;
  /** the start of the quote, on one line */
  quote: string;
  /** the whole quote, as written: in a lookup with excerpts (an article draws a highlight alone in a paragraph as a quote) */
  text?: string;
  doc?: { kind: "book"; id: string; format: EbookFormat; at: boolean } | { kind: "article"; id: string; at: boolean };
  placements: CardPlacement[];
}

/** what a highlight with no source is named by: the start of its quote */
const LABEL_QUOTE_CHARS = 24;
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** the label of a highlight whose book or article is gone */
export const DELETED_SOURCE = "已刪除";

/**
 * How a highlight is named in a mention and on its cards: its book and where in it ("快思慢想 p.12"), its article's
 * title (and where, when that was typed), the source typed for it, else the start of its quote. Its book or article
 * gone (deleted, or `doc` not found): "已刪除".
 */
export function highlightLabel(
  h: Pick<HighlightRecord, "quote" | "where" | "source"> & { doc?: HighlightDoc },
  doc?: { title: string; deleted?: boolean },
): string {
  if (h.doc) {
    if (!doc || doc.deleted) return DELETED_SOURCE;
    const where = oneLine(h.where);
    return h.doc.kind === "book" ? passageLabel(doc.title, where) : where ? `${doc.title} · ${where}` : doc.title;
  }
  const source = oneLine(h.source ?? "");
  if (source) return source;
  const quote = Array.from(oneLine(h.quote));
  return quote.length > LABEL_QUOTE_CHARS ? `${quote.slice(0, LABEL_QUOTE_CHARS).join("")}…` : quote.join("");
}

/** where a highlight leads */
export type HighlightTarget = { bookId: string; at?: string } | { articleId: string; at?: string } | { spaceId: string; elementId: string };

/**
 * Where a highlight opens from `currentSpaceId`: its book or article, at the highlight when it has a place there;
 * else its card in this space, else its first card; undefined when it has none of these.
 */
export function highlightTarget(s: HighlightSummary, currentSpaceId?: string): HighlightTarget | undefined {
  if (s.doc) {
    const at = s.doc.at ? { at: s.id } : {};
    return s.doc.kind === "book" ? { bookId: s.doc.id, ...at } : { articleId: s.doc.id, ...at };
  }
  const copy = s.placements.find((p) => p.spaceId === currentSpaceId) ?? s.placements[0];
  return copy ? { spaceId: copy.spaceId, elementId: copy.id } : undefined;
}

/** a book, at a highlight of it when `id` is not the book's */
export const ebookHref = (s: Pick<EbookSummary, "id" | "bookId">) =>
  `/books/${encodeURIComponent(s.bookId)}${s.id === s.bookId ? "" : `?at=${encodeURIComponent(s.id)}`}`;

export type ElementSummary =
  | SpaceTargetSummary
  | ArticleSummary
  | EbookSummary
  | HighlightSummary
  | { status: "deleted"; id: string }
  | { status: "private"; id: string };

export interface RelationsResult {
  element: ElementSummary;
  mentions: ElementSummary[];
  mentionedBy: ElementSummary[];
  arrows: ElementSummary[];
}
