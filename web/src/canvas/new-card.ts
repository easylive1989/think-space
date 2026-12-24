import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { ARTICLE_CARD_SIZE, BOARD_CARD_SIZE, buildArticleCard, buildBoardCard, buildCard, buildEmbed, CARD_SIZE, EMBED_SIZE, parseEmbedUrl, type CardKind } from "@think/shared";

export { CARD_SIZE, newElementId } from "@think/shared";

export const STICKY_COLORS = ["#fff3a3", "#ffd6a5", "#caffbf", "#a0c4ff", "#ffc6ff"];

/** a card centred on (x, y) in scene coordinates */
export function newCard(kind: CardKind, center: { x: number; y: number }): ExcalidrawElement {
  const { width, height } = CARD_SIZE[kind];
  // Excalidraw assigns a fractional index when the element enters the scene
  const card = buildCard({ kind, text: "", x: center.x - width / 2, y: center.y - height / 2, index: null });
  const data = card.data as ExcalidrawElement;
  return { ...data, customData: { kind, text: "" } } as unknown as ExcalidrawElement;
}

/** a web page or video centred on (x, y); the link must be one parseEmbedUrl accepts */
export function newEmbed(o: { url: string; title: string }, center: { x: number; y: number }): ExcalidrawElement {
  const { width, height } = EMBED_SIZE[parseEmbedUrl(o.url)?.kind ?? "web"];
  return buildEmbed({ ...o, x: center.x - width / 2, y: center.y - height / 2, index: null }).data as ExcalidrawElement;
}

/** a board card (白板卡) of `spaceId` centred on (x, y) */
export function newBoardCard(spaceId: string, center: { x: number; y: number }): ExcalidrawElement {
  const { width, height } = BOARD_CARD_SIZE;
  return buildBoardCard({ spaceId, x: center.x - width / 2, y: center.y - height / 2, index: null }).data as ExcalidrawElement;
}

/** an article card (文章卡) of `articleId` centred on (x, y) */
export function newArticleCard(articleId: string, center: { x: number; y: number }): ExcalidrawElement {
  const { width, height } = ARTICLE_CARD_SIZE;
  return buildArticleCard({ articleId, x: center.x - width / 2, y: center.y - height / 2, index: null }).data as ExcalidrawElement;
}
