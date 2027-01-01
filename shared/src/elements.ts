import { generateNKeysBetween } from "fractional-indexing";
import { DEFAULT_HIGHLIGHT_COLOR, type ElementInput, type ElementKind, type HighlightColor, type HighlightDoc } from "./model";
import { EMBED_SIZE, embedText, parseEmbedUrl } from "./embeds";
import { cleanCardTitle, literalText, mentionsAsNames, safeMentionLabel } from "./links";

/**
 * Builds Excalidraw 0.18 elements as the server stores them (ElementInput), for anything that adds to a space
 * without a canvas: the think CLI, and the canvas's own "add card" buttons. Written out by hand: Excalidraw's
 * element helpers need a real canvas.
 */

export const CARD_LINK_PREFIX = "thinkspace://card/";
export type CardKind = "sticky";
/** the paper of a card that had none: a rectangle, ellipse or plain text card turned into a sticky note */
export const PLAIN_NOTE_COLOR = "#ffffff";
/**
 * Rectangle, ellipse and plain text cards are gone (2026-11-18, docs/superpowers/specs/2026-11-18-unified-cards-design.md).
 * They were sticky notes with customData.shape, filled with customData.fill, their element transparent. This is the
 * sticky note such a card becomes: its fill as its paper (white without one), its size, text and font size as they
 * were; a rectangle's or ellipse's text was centred unless it said otherwise, so it says so now. Any other data is
 * returned as it is (the same object).
 */
export function plainSticky<T extends { customData?: any }>(data: T): T {
  const custom = data.customData;
  if (!custom || typeof custom !== "object" || custom.shape === undefined) return data;
  const { shape, fill, ...rest } = custom as Record<string, unknown>;
  const centred = shape === "rectangle" || shape === "ellipse";
  return {
    ...data, strokeColor: "#bbbbbb", backgroundColor: typeof fill === "string" && fill !== "transparent" ? fill : PLAIN_NOTE_COLOR,
    customData: {
      ...rest, ...(centred && rest.textAlign === undefined ? { textAlign: "center" } : {}),
      ...(centred && rest.verticalAlign === undefined ? { verticalAlign: "middle" } : {}),
    },
  };
}

export const CARD_SIZE: Record<CardKind, { width: number; height: number; backgroundColor: string }> = {
  sticky: { width: 200, height: 200, backgroundColor: "#fff3a3" },
};

/** the text sizes a card offers, in px; a card without customData.fontSize shows DEFAULT_CARD_FONT_SIZE */
export const CARD_FONT_SIZES = [
  { label: "小", size: 12 },
  { label: "中", size: 14 },
  { label: "大", size: 18 },
  { label: "特大", size: 24 },
] as const;
export const DEFAULT_CARD_FONT_SIZE = 14;

/** a usable font size from stored data, or undefined for the default */
export function cardFontSize(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 8 && value <= 96 ? value : undefined;
}

export type CardTextAlign = "left" | "center" | "right";
export type CardVerticalAlign = "top" | "middle" | "bottom";
export const CARD_TEXT_ALIGNS: readonly CardTextAlign[] = ["left", "center", "right"];
export const CARD_VERTICAL_ALIGNS: readonly CardVerticalAlign[] = ["top", "middle", "bottom"];
/** a usable alignment from stored data (customData.textAlign / verticalAlign), or undefined for the card's default */
export const cardTextAlign = (value: unknown): CardTextAlign | undefined =>
  CARD_TEXT_ALIGNS.includes(value as CardTextAlign) ? (value as CardTextAlign) : undefined;
export const cardVerticalAlign = (value: unknown): CardVerticalAlign | undefined =>
  CARD_VERTICAL_ALIGNS.includes(value as CardVerticalAlign) ? (value as CardVerticalAlign) : undefined;
/** where a card's text sits when it sets no alignment: top left */
export const defaultCardAlign = (): { textAlign: CardTextAlign; verticalAlign: CardVerticalAlign } => ({ textAlign: "left", verticalAlign: "top" });

const randomInt = () => crypto.getRandomValues(new Uint32Array(1))[0]! >>> 1;

/** url-safe and within the server's id format; never starting with "-", which reads like a command-line option */
export function newElementId(): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(15));
    const id = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_");
    if (!id.startsWith("-")) return id;
  }
}

/**
 * n fractional indices after `last` (null = empty scene), in the format Excalidraw orders elements by.
 * Hand-made indices may not be valid keys (a trailing 0, say); the library refuses those, so a key just below
 * them is used instead, and every key generated after that still sorts after `last`.
 */
export function indicesAfter(last: string | null, n: number): string[] {
  if (last === null) return generateNKeysBetween(null, null, n);
  try {
    return generateNKeysBetween(last, null, n);
  } catch {
    const trimmed = last.replace(/0+$/, "");
    try {
      return generateNKeysBetween(trimmed || null, null, n).map((k) => (k > last ? k : `${last}V${k}`));
    } catch {
      // nothing usable: sort after it by extending it, which is always larger
      return Array.from({ length: n }, (_, i) => `${last}V${String.fromCharCode(65 + i)}`);
    }
  }
}

/** the fields every Excalidraw element has */
export function elementBase(id: string, type: string, o: { x: number; y: number; width: number; height: number; index: string | null }) {
  return {
    id, type, x: o.x, y: o.y, width: o.width, height: o.height, angle: 0,
    strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid",
    roundness: null, roughness: 0, opacity: 100, seed: randomInt(), version: 1, versionNonce: randomInt(), index: o.index,
    isDeleted: false, groupIds: [], frameId: null as string | null, boundElements: null as { id: string; type: string }[] | null,
    updated: Date.now(), link: null as string | null, locked: false,
  };
}

/** a sticky or text card with its top-left corner at (x, y); the text lives in ElementInput.text, like the canvas saves it */
export function buildCard(o: {
  kind: CardKind; text: string; x: number; y: number; width?: number; height?: number;
  /** a sticky note's title (customData.title); none when empty */
  title?: string;
  /** null: let the canvas assign one when the card enters its scene */
  color?: string; frameId?: string | null; index: string | null;
}): ElementInput {
  const size = CARD_SIZE[o.kind];
  const id = newElementId();
  return {
    id, kind: o.kind, text: o.text,
    data: {
      ...elementBase(id, "embeddable", { x: o.x, y: o.y, width: o.width ?? size.width, height: o.height ?? size.height, index: o.index }),
      strokeColor: "#bbbbbb", backgroundColor: o.color ?? size.backgroundColor, strokeWidth: 1,
      frameId: o.frameId ?? null, link: `${CARD_LINK_PREFIX}${id}`,
      customData: withCardTitle({ kind: o.kind }, o.title),
    },
  };
}

/** customData with a sticky note's title set, or taken off when it is empty */
export function withCardTitle<T extends Record<string, unknown>>(customData: T, title: string | undefined): T {
  const { title: _, ...rest } = customData;
  const clean = cleanCardTitle(title);
  return (clean ? { ...rest, title: clean } : rest) as T;
}

/** how much of the words selected a highlight keeps */
export const QUOTE_MAX = 2000;
/** between what a space holds and something added to the right of it */
const PLACE_GAP = 80;
const QUOTE_WIDTH = 280;
const QUOTE_MAX_HEIGHT = 640;

/**
 * Where something added to a space without a canvas goes: to the right of everything already there, top-aligned
 * with it ((0, 0) on an empty space); `last`: the topmost z-order index there (or `after`, when above), to draw it
 * above everything.
 */
function rightOfEverything(existing: { data: unknown }[], after: string | null = null): { x: number; y: number; last: string | null } {
  let x1 = -Infinity, y0 = Infinity;
  let last: string | null = after;
  for (const e of existing) {
    const d = e.data as { x?: number; y?: number; width?: number; height?: number; index?: unknown; isDeleted?: boolean };
    if (d.isDeleted) continue;
    if (typeof d.x === "number" && typeof d.y === "number") {
      x1 = Math.max(x1, d.x + (d.width ?? 0));
      y0 = Math.min(y0, d.y);
    }
    if (typeof d.index === "string" && (last === null || d.index > last)) last = d.index;
  }
  return { x: x1 === -Infinity ? 0 : Math.round(x1 + PLACE_GAP), y: y0 === Infinity ? 0 : Math.round(y0), last };
}

/** a highlight card's height for its text: about 18 characters a line at its width, each paragraph starting a line */
function quoteHeight(text: string, extraLines: number): number {
  const lines = text.split("\n").reduce((n, p) => n + Math.max(1, Math.ceil(Array.from(p).length / 18)), 0) + extraLines;
  return Math.min(QUOTE_MAX_HEIGHT, 24 + lines * 22);
}

/** a highlight's card draws itself from this: its colour (absent for yellow), and whether its text ends in a source line */
export interface QuoteCardData {
  kind: "quote"; color?: Exclude<HighlightColor, "yellow">; sourced?: true;
  /**
   * on a card made without the server (SpaceDraft.addHighlight: the CLI's, the connector's) until it is saved: the
   * highlight it is a card of. The server makes it that highlight's card and keeps the content above alone
   */
  highlight?: string;
}

/**
 * What every card of a highlight shows, made from the highlight alone (the server writes it over whatever a canvas
 * sends): the quote, then "— " and its source after a blank line when it has one. A book or article is a mention of
 * the highlight itself, named `label`, so it opens there; a source typed by hand is its text. The quote and a typed
 * source read as themselves, never as mentions or colours.
 */
export function quoteCardContent(
  h: { id: string; quote: string; color: HighlightColor; doc?: HighlightDoc; source?: string },
  label: string,
): { text: string; customData: QuoteCardData } {
  const quote = literalText(h.quote.trim());
  const typed = h.source?.replace(/\s+/g, " ").trim();
  const source = h.doc ? `[[${h.id}|${safeMentionLabel(label.replace(/\s+/g, " ").trim())}]]` : typed ? literalText(typed) : "";
  return {
    text: source ? `${quote}\n\n— ${source}` : quote,
    customData: {
      kind: "quote", ...(h.color !== DEFAULT_HIGHLIGHT_COLOR ? { color: h.color as Exclude<HighlightColor, "yellow"> } : {}),
      ...(source ? { sourced: true as const } : {}),
    },
  };
}

/**
 * A highlight put into an article (送到文章): what its card shows, as a markdown blockquote, so the source is the same
 * mention that opens the highlight where it was drawn.
 */
export function quoteMarkdown(
  h: { id: string; quote: string; color: HighlightColor; doc?: HighlightDoc; source?: string },
  label: string,
): string {
  return quoteCardContent(h, label).text.split("\n").map((line) => (line.trim() ? `> ${line}` : ">")).join("\n");
}

/**
 * A new card of a highlight for a space: centred on `center` when given (the middle of the screen), else to the right
 * of what the space holds, top-aligned with it; drawn above everything there. `existing`: the space's elements as stored;
 * `after`: the highest index it ever held, deleted elements' too (see SpaceDraft).
 */
export function buildHighlightCard(
  h: { id: string; quote: string; color: HighlightColor; doc?: HighlightDoc; source?: string },
  label: string,
  o: { existing: { data: unknown }[]; after?: string | null; center?: { x: number; y: number } },
): ElementInput {
  const { text, customData } = quoteCardContent(h, label);
  // as it reads: a source is the mention's name, not its markup
  const height = quoteHeight(mentionsAsNames(text), 1);
  const right = rightOfEverything(o.existing, o.after);
  const at = o.center ? { x: Math.round(o.center.x - QUOTE_WIDTH / 2), y: Math.round(o.center.y - height / 2) } : right;
  const [index] = indicesAfter(right.last, 1);
  const id = newElementId();
  return {
    id, kind: "quote", text,
    data: {
      ...elementBase(id, "embeddable", { x: at.x, y: at.y, width: QUOTE_WIDTH, height, index: index! }),
      strokeColor: "transparent", backgroundColor: "transparent", strokeWidth: 1,
      link: `${CARD_LINK_PREFIX}${id}`, customData,
    },
  };
}

/** a new 文章卡 for a space, placed by the server: to the right of what the space holds, as a highlight's card is */
export function placeArticleCard(articleId: string, o: { existing: { data: unknown }[]; after?: string | null }): ElementInput {
  const at = rightOfEverything(o.existing, o.after);
  const [index] = indicesAfter(at.last, 1);
  return buildArticleCard({ articleId, x: at.x, y: at.y, index: index! });
}

export function buildFrame(o: { name: string; x: number; y: number; width: number; height: number; index: string }): ElementInput {
  const id = newElementId();
  return { id, kind: "frame", text: o.name, data: { ...elementBase(id, "frame", o), name: o.name } };
}

/** an uploaded image (the server's file id); its title is searchable and mentionable */
export function buildImage(o: {
  fileId: string; title: string; x: number; y: number; width: number; height: number; frameId?: string | null; index: string;
}): ElementInput {
  const id = newElementId();
  return {
    id, kind: "image", text: o.title,
    data: {
      ...elementBase(id, "image", o), strokeColor: "transparent", frameId: o.frameId ?? null,
      fileId: o.fileId, status: "saved", scale: [1, 1], crop: null, customData: { title: o.title },
    },
  };
}

/** a web page or video; the link must be one parseEmbedUrl accepts */
export function buildEmbed(o: {
  url: string; title?: string; x: number; y: number; width?: number; height?: number; frameId?: string | null; index: string | null;
}): ElementInput {
  const target = parseEmbedUrl(o.url);
  if (!target) throw new Error(`無法嵌入這個網址：${o.url}`);
  const size = EMBED_SIZE[target.kind];
  const title = o.title?.trim() ?? "";
  const id = newElementId();
  return {
    id, kind: "embed", text: embedText(title, target.url),
    data: {
      ...elementBase(id, "embeddable", { x: o.x, y: o.y, width: o.width ?? size.width, height: o.height ?? size.height, index: o.index }),
      strokeColor: "#bbbbbb", backgroundColor: "#ffffff", strokeWidth: 1,
      frameId: o.frameId ?? null, link: target.url, customData: title ? { title } : {},
    },
  };
}

/** a 白板卡 (board card) as it is first placed */
export const BOARD_CARD_SIZE = { width: 220, height: 180 };
const BOARD_SPACE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** a board card draws itself from this: the space it shows */
export interface BoardCardData { kind: "board"; space: string }

/**
 * What a board card holds, made from its space's id alone (the server writes it over whatever a canvas sends): a
 * mention of the space with no name, so the space's 被提到 lists the card, and its name and cover are looked up as it
 * is drawn (a rename never rewrites a card).
 */
export const boardCardContent = (spaceId: string): { text: string; customData: BoardCardData } =>
  ({ text: `[[${spaceId}|]]`, customData: { kind: "board", space: spaceId } });

/** the space a board card's drawing shows; undefined when it names none, or no id */
export function boardSpaceOf(data: unknown): string | undefined {
  const space = (data as { customData?: { space?: unknown } } | null)?.customData?.space;
  return typeof space === "string" && BOARD_SPACE_ID.test(space) ? space : undefined;
}

/** a card of another space (白板卡), with its top-left corner at (x, y) */
export function buildBoardCard(o: { spaceId: string; x: number; y: number; frameId?: string | null; index: string | null }): ElementInput {
  const id = newElementId();
  const { text, customData } = boardCardContent(o.spaceId);
  return {
    id, kind: "board", text,
    data: {
      ...elementBase(id, "embeddable", { x: o.x, y: o.y, ...BOARD_CARD_SIZE, index: o.index }),
      strokeColor: "transparent", backgroundColor: "transparent", strokeWidth: 1,
      frameId: o.frameId ?? null, link: `${CARD_LINK_PREFIX}${id}`, customData,
    },
  };
}

/**
 * a 文章卡 (article card, element kind "reading": not "article", which a summary of an article itself is) as it is
 * first placed
 */
export const ARTICLE_CARD_SIZE = { width: 260, height: 180 };
const ARTICLE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** an article card draws itself from this: the article (or note) it shows */
export interface ArticleCardData { kind: "reading"; article: string }

/**
 * What an article card holds, made from its article's id alone (the server writes it over whatever a canvas sends): a
 * mention of the article with no name, so the article's 被提到 lists the card, and its title, folder and excerpt are
 * looked up as it is drawn (a rename or an edit never rewrites a card).
 */
export const articleCardContent = (articleId: string): { text: string; customData: ArticleCardData } =>
  ({ text: `[[${articleId}|]]`, customData: { kind: "reading", article: articleId } });

/** the article an article card's drawing shows; undefined when it names none, or no id */
export function articleCardOf(data: unknown): string | undefined {
  const article = (data as { customData?: { article?: unknown } } | null)?.customData?.article;
  return typeof article === "string" && ARTICLE_ID.test(article) ? article : undefined;
}

/** a card of an article (文章卡), with its top-left corner at (x, y) */
export function buildArticleCard(o: { articleId: string; x: number; y: number; frameId?: string | null; index: string | null }): ElementInput {
  const id = newElementId();
  const { text, customData } = articleCardContent(o.articleId);
  return {
    id, kind: "reading", text,
    data: {
      ...elementBase(id, "embeddable", { x: o.x, y: o.y, ...ARTICLE_CARD_SIZE, index: o.index }),
      strokeColor: "transparent", backgroundColor: "transparent", strokeWidth: 1,
      frameId: o.frameId ?? null, link: `${CARD_LINK_PREFIX}${id}`, customData,
    },
  };
}

/** a 互動頁卡 (page card) as it is first placed: room for a figure or a chart */
export const PAGE_CARD_SIZE = { width: 640, height: 420 };
const PAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** an uploaded image's id (files/file-id.ts on the server) */
const FILE_ID = /^[A-Za-z0-9_-]{22}$/;
export const PAGE_TITLE_MAX = 200;
export const DEFAULT_PAGE_TITLE = "互動頁";

/** a page card draws itself from this: the page (互動頁) it shows, its name, and maybe a picture until it is started */
export interface PageCardData { kind: "page"; page: string; title: string; cover?: string }

/**
 * What a page card holds (the server writes it over whatever is sent): its name, tidied, as its text (so a search
 * finds it; its marks escaped, no mention or colour) and in customData with the page and the cover.
 */
export function pageCardContent(o: { page: string; title: string; cover?: string }): { text: string; customData: PageCardData } {
  const tidy = o.title.replace(/\s+/g, " ").trim();
  const title = tidy ? [...tidy].slice(0, PAGE_TITLE_MAX).join("") : DEFAULT_PAGE_TITLE;
  return { text: literalText(title), customData: { kind: "page", page: o.page, title, ...(o.cover ? { cover: o.cover } : {}) } };
}

/** what a page card's drawing shows; undefined when it names no page. A cover that is no image id is left out */
export function pageCardOf(data: unknown): { page: string; title: string; cover?: string } | undefined {
  const c = (data as { customData?: { page?: unknown; title?: unknown; cover?: unknown } } | null)?.customData;
  if (typeof c?.page !== "string" || !PAGE_ID.test(c.page)) return undefined;
  const title = typeof c.title === "string" ? c.title : "";
  // a cover is an image's id, or none: anything else is refused, not dropped (a typo must not pass for no cover)
  if (c.cover !== undefined && c.cover !== null && (typeof c.cover !== "string" || !FILE_ID.test(c.cover))) return undefined;
  return { page: c.page, title, ...(typeof c.cover === "string" ? { cover: c.cover } : {}) };
}

/** a card of an uploaded page (互動頁卡), with its top-left corner at (x, y) */
export function buildPageCard(o: {
  pageId: string; title: string; cover?: string; x: number; y: number; width?: number; height?: number; frameId?: string | null; index: string | null;
}): ElementInput {
  const id = newElementId();
  const { text, customData } = pageCardContent({ page: o.pageId, title: o.title, cover: o.cover });
  return {
    id, kind: "page", text,
    data: {
      ...elementBase(id, "embeddable", { x: o.x, y: o.y, width: o.width ?? PAGE_CARD_SIZE.width, height: o.height ?? PAGE_CARD_SIZE.height, index: o.index }),
      strokeColor: "transparent", backgroundColor: "transparent", strokeWidth: 1,
      frameId: o.frameId ?? null, link: `${CARD_LINK_PREFIX}${id}`, customData,
    },
  };
}

/**
 * The kinds one card can be in several spaces as: sticky notes (embeds were too, until 2026-12-10: a board's embed is
 * its own now, Paul). Each copy is an element of its own space, with its own id and
 * place; the server keeps their text and look in step (elements.card_id).
 */
export const SHAREABLE_KINDS: readonly ElementKind[] = ["sticky"];
export const canShare = (kind: ElementKind) => SHAREABLE_KINDS.includes(kind);

/** what the copies of a shared card have in common; where each copy sits, its size and its z-order are its space's own */
export interface SharedCardContent {
  kind: ElementKind;
  text: string;
  /** a card's colour and customData (font size, alignment) */
  look: Record<string, unknown>;
}

type ElementData = Record<string, unknown>;
const dataOf = (el: { data: unknown }) => (el.data ?? {}) as ElementData;
/** customData as stored: a card's text lives in ElementInput.text, never here */
function customDataOf(d: ElementData): ElementData {
  const { text: _, ...rest } = (d.customData ?? {}) as ElementData;
  return rest;
}

export function sharedCardContent(el: Pick<ElementInput, "kind" | "text" | "data">): SharedCardContent {
  const d = dataOf(el);
  // a card's link names the element it is on, so it is each copy's own
  const look = { backgroundColor: d.backgroundColor ?? null, customData: customDataOf(d) };
  return { kind: el.kind, text: el.text, look };
}

/** JSON with object keys sorted and undefined members left out, so equal values always read the same */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    const entries = Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

export const sameSharedContent = (a: Pick<ElementInput, "kind" | "text" | "data">, b: Pick<ElementInput, "kind" | "text" | "data">) =>
  stable(sharedCardContent(a)) === stable(sharedCardContent(b));

/**
 * The copy with `from`'s text and look, still where it was, as it was in its own space: a new version of its drawing,
 * edited when `from` was, as an edit made there would be (and the same every time, for the server's rules)
 */
export function withSharedCardContent(copy: ElementInput, from: Pick<ElementInput, "kind" | "text" | "data">): ElementInput {
  const { look } = sharedCardContent(from);
  const d = dataOf(copy);
  const f = dataOf(from);
  const num = (v: unknown, otherwise: unknown) => (typeof v === "number" ? v : otherwise);
  return {
    id: copy.id, kind: from.kind, text: from.text,
    data: {
      ...d, ...look, version: (num(d.version, 0) as number) + 1,
      versionNonce: num(f.versionNonce, d.versionNonce), updated: num(f.updated, d.updated),
    },
  };
}

/**
 * A new copy of a card for another space: same text, look, size and angle, but none of the source space's frames,
 * groups or arrows. Centred on `center` when given (the middle of the screen), else to the right of what the space
 * holds; drawn above everything there. `existing`: the target space's elements as stored; `after`: the highest index
 * it ever held, deleted elements' too (see SpaceDraft).
 */
export function buildCardCopy(
  source: ElementInput,
  o: { existing: { data: unknown }[]; after?: string | null; center?: { x: number; y: number } },
): ElementInput {
  if (!canShare(source.kind)) throw new Error(`only cards can be in several spaces, not ${source.kind}`);
  const d = dataOf(source);
  const width = typeof d.width === "number" ? d.width : 0;
  const height = typeof d.height === "number" ? d.height : 0;
  const right = rightOfEverything(o.existing, o.after);
  const at = o.center ? { x: Math.round(o.center.x - width / 2), y: Math.round(o.center.y - height / 2) } : right;
  const [index] = indicesAfter(right.last, 1);
  const id = newElementId();
  return {
    id, kind: source.kind, text: source.text,
    data: {
      ...d, id, x: at.x, y: at.y, index, version: 1, versionNonce: randomInt(), updated: Date.now(), isDeleted: false,
      frameId: null, groupIds: [], boundElements: null, locked: false,
      link: `${CARD_LINK_PREFIX}${id}`, customData: customDataOf(d),
    },
  };
}

type Box = { x: number; y: number; width: number; height: number };
const GAP = 8;

/** where the line from the box's centre towards (dx, dy) leaves the box */
function edge(b: Box, dx: number, dy: number) {
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  const tx = dx === 0 ? Infinity : b.width / 2 / Math.abs(dx);
  const ty = dy === 0 ? Infinity : b.height / 2 / Math.abs(dy);
  const t = Math.min(tx, ty);
  return { x: cx + dx * t, y: cy + dy * t };
}

/** the straight line between two boxes' facing edges, leaving Excalidraw's usual gap at each end */
function route(a: Box, b: Box) {
  const dx = b.x + b.width / 2 - (a.x + a.width / 2);
  const dy = b.y + b.height / 2 - (a.y + a.height / 2);
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const start = edge(a, ux, uy);
  const end = edge(b, -ux, -uy);
  const sx = start.x + ux * GAP;
  const sy = start.y + uy * GAP;
  const ex = end.x - ux * GAP;
  const ey = end.y - uy * GAP;
  return { x: sx, y: sy, width: Math.abs(ex - sx), height: Math.abs(ey - sy), points: [[0, 0], [ex - sx, ey - sy]] };
}

/** the same arrow, redrawn between its two (possibly moved or resized) ends; bindings unchanged */
export function routeArrow(arrow: ElementInput, from: ElementInput, to: ElementInput): ElementInput {
  return { ...arrow, data: { ...(arrow.data as object), ...route(from.data as Box, to.data as Box) } };
}

/** an arrow bound to both elements, plus both elements with the arrow added to their boundElements */
export function buildArrow(o: { from: ElementInput; to: ElementInput; index: string }): {
  arrow: ElementInput; from: ElementInput; to: ElementInput;
} {
  const a = o.from.data as Box & { boundElements?: { id: string; type: string }[] | null };
  const b = o.to.data as Box & { boundElements?: { id: string; type: string }[] | null };
  const id = newElementId();
  const line = route(a, b);
  const arrow: ElementInput = {
    id, kind: "shape", text: "",
    data: {
      ...elementBase(id, "arrow", { x: line.x, y: line.y, width: line.width, height: line.height, index: o.index }),
      points: line.points, lastCommittedPoint: null, elbowed: false,
      startArrowhead: null, endArrowhead: "arrow",
      startBinding: { elementId: o.from.id, focus: 0, gap: GAP }, endBinding: { elementId: o.to.id, focus: 0, gap: GAP },
    },
  };
  const bind = (el: ElementInput, bound: { id: string; type: string }[] | null | undefined): ElementInput => ({
    ...el, data: { ...(el.data as object), boundElements: [...(bound ?? []), { id, type: "arrow" }] },
  });
  return { arrow, from: bind(o.from, a.boundElements), to: bind(o.to, b.boundElements) };
}

/**
 * Excalidraw's element type each kind is kept as. A canvas holds only these: Excalidraw also knows a frame that
 * loads a web page by itself, with no click (type "iframe", and its "magicframe"), which nothing here makes; one
 * that came in from elsewhere (a pasted scene, a library, a request written by hand) is neither saved nor drawn.
 * A shape may be an embeddable: one drawn with Excalidraw's tool whose link the canvas cannot show (it draws nothing).
 */
const TYPES_OF_KIND: Record<ElementKind, readonly string[]> = {
  sticky: ["embeddable"], markdown: ["embeddable"], quote: ["embeddable"], board: ["embeddable"], page: ["embeddable"], reading: ["embeddable"], embed: ["embeddable"],
  image: ["image"], frame: ["frame"],
  shape: ["rectangle", "diamond", "ellipse", "arrow", "line", "freedraw", "text", "embeddable"],
  // a diagram's elements: their data is the diagram's own (shared/src/mind-map.ts, loop-diagram.ts), never one of
  // Excalidraw's
  node: ["mind", "loop"],
  link: ["loop"],
  chart: ["loop"],
};
const DIAGRAM_KINDS = new Set<string>(["node", "link", "chart"]);
const HELD_TYPES = new Set(Object.entries(TYPES_OF_KIND).flatMap(([kind, types]) => (DIAGRAM_KINDS.has(kind) ? [] : types)));

/** true when an element's data is of a type its kind is kept as */
export const fitsKind = (kind: ElementKind, data: unknown): boolean =>
  TYPES_OF_KIND[kind].includes((data as { type?: unknown } | null)?.type as string);

/** true for an Excalidraw element (by its type) a canvas holds */
export const isHeldType = (type: unknown): boolean => typeof type === "string" && HELD_TYPES.has(type);

/** a scene without what a canvas does not hold; null when all of it is held (run on every change: no new scene then) */
export function onlyHeld<T extends { type: string }>(scene: readonly T[]): T[] | null {
  return scene.every((el) => isHeldType(el.type)) ? null : scene.filter((el) => isHeldType(el.type));
}
