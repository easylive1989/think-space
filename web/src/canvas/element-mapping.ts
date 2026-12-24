import type { ElementInput, ElementRecord } from "@think/shared";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData, DataURL } from "@excalidraw/excalidraw/types";

export { CARD_LINK_PREFIX, type CardKind } from "@think/shared";
import {
  articleCardContent, articleCardOf, boardCardContent, cleanCardTitle, boardSpaceOf, pageCardContent, pageCardOf, CARD_LINK_PREFIX, cardFontSize, cardTextAlign, cardVerticalAlign, defaultCardAlign, embedText, highlightColor, parseEmbedUrl, plainSticky,
  DEFAULT_HIGHLIGHT_COLOR, type CardKind, type CardTextAlign, type CardVerticalAlign, type HighlightColor,
} from "@think/shared";
/**
 * fontSize: px, absent for the default size;
 * textAlign, verticalAlign: absent for the card's default (defaultCardAlign).
 * A highlight's card (kind "quote") has its highlight's colour, and `sourced` when its last paragraph names its source;
 * the server writes what it says (its text and these two), so it has nothing else.
 */
export type CardData =
  | {
    kind: CardKind; text: string; fontSize?: number;
    textAlign?: CardTextAlign; verticalAlign?: CardVerticalAlign;
    /** a sticky note's title (customData.title), shown bold above its text; absent for none */
    title?: string;
  }
  | { kind: "quote"; text: string; color: HighlightColor; sourced?: true; fontSize?: undefined; textAlign?: undefined; verticalAlign?: undefined; title?: undefined };

export const isCard = (el: { type: string; link?: string | null }): boolean =>
  el.type === "embeddable" && !!el.link?.startsWith(CARD_LINK_PREFIX);

/** a web page or video: an embeddable whose link is a real http(s) link, not a card's */
export const isEmbed = (el: { type: string; link?: string | null }): boolean =>
  el.type === "embeddable" && !!el.link && parseEmbedUrl(el.link) !== null;

/** the space a 白板卡 (board card) shows; undefined for anything else */
export const boardOf = (el: ExcalidrawElement): string | undefined =>
  isCard(el) && el.customData?.kind === "board" ? boardSpaceOf(el) : undefined;

/** the article a 文章卡 (article card) shows; undefined for anything else */
export const articleOf = (el: ExcalidrawElement): string | undefined =>
  isCard(el) && el.customData?.kind === "reading" ? articleCardOf(el) : undefined;

/** the page a 互動頁卡 (page card) shows, its name and cover; undefined for anything else */
export const pageOf = (el: ExcalidrawElement): { page: string; title: string; cover?: string } | undefined =>
  isCard(el) && el.customData?.kind === "page" ? pageCardOf(el) : undefined;

/** a card with text (sticky note, highlight's card); null for anything else, board, page and article cards among them */
export function cardData(el: ExcalidrawElement): CardData | null {
  if (!isCard(el)) return null;
  // a rectangle, ellipse or plain text card (gone since 2026-11-18) left in an open tab or pasted reads as the sticky note the server makes it
  const custom = (plainSticky(el).customData ?? {}) as Record<string, unknown> & { text?: string };
  if (custom.kind === "board" || custom.kind === "page" || custom.kind === "reading") return null;
  if (custom.kind === "quote") {
    return { kind: "quote", text: custom.text ?? "", color: highlightColor(custom.color), ...(custom.sourced === true ? { sourced: true as const } : {}) };
  }
  const fontSize = cardFontSize(custom.fontSize);
  // a text card (gone since 2026-11-01) left in an open tab or old data reads as the sticky note the server makes it
  const kind = "sticky";
  const defaults = defaultCardAlign();
  const textAlign = cardTextAlign(custom.textAlign);
  const verticalAlign = cardVerticalAlign(custom.verticalAlign);
  const title = cleanCardTitle(custom.title);
  return {
    kind, text: custom.text ?? "", ...(title ? { title } : {}), ...(fontSize ? { fontSize } : {}),
    ...(textAlign && textAlign !== defaults.textAlign ? { textAlign } : {}),
    ...(verticalAlign && verticalAlign !== defaults.verticalAlign ? { verticalAlign } : {}),
  };
}

/** every scene element is saved; deleted ones are handled by the save queue, not here */
export function toInput(el: ExcalidrawElement): ElementInput {
  const board = boardOf(el);
  if (board) {
    // the server writes these from the space's id whatever is sent
    const { text, customData } = boardCardContent(board);
    return { id: el.id, kind: "board", text, data: { ...el, customData } };
  }
  const article = articleOf(el);
  if (article) {
    // the server writes these from the article's id whatever is sent
    const { text, customData } = articleCardContent(article);
    return { id: el.id, kind: "reading", text, data: { ...el, customData } };
  }
  const page = pageOf(el);
  if (page) {
    // the server writes these from the page, name and cover whatever is sent
    const { text, customData } = pageCardContent(page);
    return { id: el.id, kind: "page", text, data: { ...el, customData } };
  }
  const card = cardData(el);
  if (card?.kind === "quote") {
    // the server writes these from the highlight whatever is sent; sent as they are, a save without a change stays one
    const customData = { kind: "quote", ...(card.color !== DEFAULT_HIGHLIGHT_COLOR ? { color: card.color } : {}), ...(card.sourced ? { sourced: true } : {}) };
    return { id: el.id, kind: "quote", text: card.text, data: { ...el, customData } };
  }
  if (card) {
    // the text lives in ElementRecord.text only (P3)
    const customData = {
      kind: card.kind, ...(card.fontSize ? { fontSize: card.fontSize } : {}), ...(card.textAlign ? { textAlign: card.textAlign } : {}),
      ...(card.verticalAlign ? { verticalAlign: card.verticalAlign } : {}), ...(card.title ? { title: card.title } : {}),
    };
    return { id: el.id, kind: card.kind, text: card.text, data: { ...plainSticky(el), customData } };
  }
  if (isEmbed(el)) return { id: el.id, kind: "embed", text: embedText(String(el.customData?.title ?? ""), parseEmbedUrl(el.link!)!.url), data: el };
  if (el.type === "frame") return { id: el.id, kind: "frame", text: el.name ?? "", data: el };
  // the file is uploaded before Excalidraw inserts the image, so the stored copy is always "saved"
  if (el.type === "image") return { id: el.id, kind: "image", text: String(el.customData?.title ?? ""), data: { ...el, status: "saved" } };
  if (el.type === "text") return { id: el.id, kind: "shape", text: el.text, data: el };
  return { id: el.id, kind: "shape", text: "", data: el };
}

export function fromRecord(rec: ElementRecord): ExcalidrawElement {
  const data = (rec.kind === "sticky" ? plainSticky(rec.data as ExcalidrawElement) : rec.data) as ExcalidrawElement;
  if (rec.kind === "sticky" || rec.kind === "markdown" || rec.kind === "quote") {
    return { ...data, customData: { ...data.customData, kind: rec.kind === "markdown" ? "sticky" : rec.kind, text: rec.text } };
  }
  if (rec.kind === "frame") return { ...data, name: rec.text } as ExcalidrawElement;
  return data;
}

/**
 * Excalidraw z-order: ascending fractional `index`; at the same index a live element before a deleted one, then by id.
 * Excalidraw renumbers the later of two elements with one index (and bumps its version): the server gives a new
 * element an index after its live elements, which one deleted here may still have, and moving that deleted one shows
 * nothing and saves nothing, while moving the new one would write it back as this tab's change.
 */
export function sortForScene<T extends { id: string; index?: string | null; isDeleted?: boolean }>(els: T[]): T[] {
  return [...els].sort((a, b) => {
    const ai = a.index ?? "";
    const bi = b.index ?? "";
    if (ai !== bi) return ai < bi ? -1 : 1;
    if (!a.isDeleted !== !b.isDeleted) return a.isDeleted ? 1 : -1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** the scene's image files as same-origin urls; Excalidraw only sets them as img.src, so the browser caches them */
export function filesForScene(elements: readonly ExcalidrawElement[]): BinaryFileData[] {
  const ids = new Set<string>();
  for (const el of elements) if (el.type === "image" && el.fileId) ids.add(el.fileId);
  return [...ids].map((id) => ({
    id: id as BinaryFileData["id"], mimeType: "image/webp", dataURL: `/api/files/${id}/display` as DataURL, created: 0,
  }));
}

/** ids the server gives uploaded files (16 random bytes, base64url) */
const isServerFileId = (id: unknown): boolean => typeof id === "string" && /^[A-Za-z0-9_-]{22}$/.test(id);

/** true when pasted elements include an image whose file was never uploaded here (copied from excalidraw.com, say) */
export const hasForeignImage = (elements: readonly { type: string }[] | undefined): boolean =>
  (elements ?? []).some((el) => el.type === "image" && !isServerFileId((el as { fileId?: unknown }).fileId));
