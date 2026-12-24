import { cardFontSize, cardTextAlign, cardVerticalAlign, plainSticky, articleCardOf, boardSpaceOf, pageCardOf, DEFAULT_CARD_FONT_SIZE } from "./elements";
import { cardTitle } from "./links";
import { highlightColor, type ElementRecord, type HighlightColor } from "./model";
import { plainText } from "./text-color";

/**
 * A space as a plain Excalidraw file (匯出所有資料, 2026-11-18): what excalidraw.com and Obsidian's Excalidraw plugin
 * open. Excalidraw's own elements go as they are; our cards (drawn by the website, their words outside Excalidraw's
 * data) become a rounded rectangle with the same id, place and paper, its words a text bound inside it, so arrows
 * bound to a card stay bound.
 */

const QUOTE_PAPER: Record<HighlightColor, string> = { yellow: "#fff3a3", green: "#caffbf", blue: "#a0c4ff", pink: "#ffc6ff" };
const PAD = 10;
const LINE_HEIGHT = 1.25;
/** Excalidraw 0.18's Helvetica: plain, and its fallbacks draw Chinese */
const FONT_FAMILY = 2;

export interface ExcalidrawFileData { id: string; mimeType: string; dataURL: string; created: number }

export interface ExportCanvasLookups {
  /** a board card's space's name; undefined when it cannot be found */
  boardName(spaceId: string): string | undefined;
  /** an image's file, read as a data URL; undefined when not there */
  image(fileId: string): { mimeType: string; dataURL: string } | undefined;
  /** a page card's page (互動頁), as a link from the space's file to the page's; undefined when not there */
  page?(pageId: string): string | undefined;
  /** an article card's article: its title, and a link from the space's file to the article's; undefined when not there */
  article?(articleId: string): { title: string; path: string } | undefined;
}

type Data = Record<string, any>;

/** the space's live elements, bottom first, as Excalidraw elements, and the images they show */
export function exportElements(records: readonly ElementRecord[], lookups: ExportCanvasLookups): { elements: unknown[]; files: Record<string, ExcalidrawFileData> } {
  const sorted = [...records].sort((a, b) => {
    const x = String((a.data as Data).index ?? ""), y = String((b.data as Data).index ?? "");
    return x < y ? -1 : x > y ? 1 : 0;
  });
  const elements: unknown[] = [];
  const files: Record<string, ExcalidrawFileData> = {};
  for (const r of sorted) {
    const d = r.data as Data;
    switch (r.kind) {
      case "sticky":
      case "markdown": {
        const paper = plainSticky(d);
        // a title (便利貼的標題) on a line of its own, a blank line before the text
        const title = cardTitle({ kind: "sticky", data: paper });
        const words = plainText(r.text);
        elements.push(...cardBox(r, String(paper.backgroundColor ?? "#fff3a3"), title ? (words.trim() ? `${title}\n\n${words}` : title) : words, paper.customData));
        break;
      }
      case "quote":
        elements.push(...cardBox(r, QUOTE_PAPER[highlightColor(d.customData?.color)], plainText(r.text), d.customData));
        break;
      case "embed":
        elements.push(...cardBox(r, "#ffffff", r.text, undefined, typeof d.link === "string" ? d.link : null));
        break;
      case "board": {
        const space = boardSpaceOf(d);
        elements.push(...cardBox(r, "#ffffff", `白板：${(space && lookups.boardName(space)) ?? "找不到這個白板"}`, undefined));
        break;
      }
      case "reading": {
        const id = articleCardOf(d);
        const article = id ? lookups.article?.(id) : undefined;
        elements.push(...cardBox(r, "#ffffff", `文章：${article?.title ?? "找不到這篇文章"}`, undefined, article?.path ?? null));
        break;
      }
      case "page": {
        const card = pageCardOf(d);
        elements.push(...cardBox(r, "#ffffff", `互動頁：${card?.title || r.text}`, undefined, (card && lookups.page?.(card.page)) ?? null));
        break;
      }
      case "image": {
        if (typeof d.fileId === "string" && !files[d.fileId]) {
          const file = lookups.image(d.fileId);
          if (file) files[d.fileId] = { id: d.fileId, ...file, created: Number(r.updatedAt) || 0 };
        }
        elements.push(d);
        break;
      }
      default:
        elements.push(d);
    }
  }
  return { elements, files };
}

/** a card as a rounded rectangle and the text bound inside it; the text's id is the card's with "-text" */
function cardBox(r: ElementRecord, paper: string, words: string, custom: Data | undefined, link: string | null = null): unknown[] {
  const { customData: _custom, ...d } = r.data as Data;
  const textId = `${r.id}-text`;
  const fontSize = cardFontSize(custom?.fontSize) ?? DEFAULT_CARD_FONT_SIZE;
  const bound = (Array.isArray(d.boundElements) ? d.boundElements : []).filter((b: { id: string }) => b.id !== textId);
  const box = {
    ...d, type: "rectangle", backgroundColor: paper, strokeColor: "#bbbbbb", strokeWidth: 1, fillStyle: "solid",
    roundness: { type: 3 }, link, boundElements: [...bound, { id: textId, type: "text" }],
  };
  const width = Math.max(0, Number(d.width) - PAD * 2);
  const wrapped = wrapText(words, width, fontSize);
  const text = {
    id: textId, type: "text", x: Number(d.x) + PAD, y: Number(d.y) + PAD, width,
    height: wrapped.split("\n").length * fontSize * LINE_HEIGHT,
    angle: d.angle ?? 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1,
    strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: d.groupIds ?? [], frameId: d.frameId ?? null,
    index: `${d.index ?? "a0"}V`, roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false,
    boundElements: null, updated: Number(d.updated) || 0, link: null, locked: false,
    // wrapped here: Excalidraw draws a file's text as it is given until someone edits it
    text: wrapped, originalText: words, fontSize, fontFamily: FONT_FAMILY,
    textAlign: cardTextAlign(custom?.textAlign) ?? "left", verticalAlign: cardVerticalAlign(custom?.verticalAlign) ?? "top",
    containerId: r.id, autoResize: true, lineHeight: LINE_HEIGHT,
  };
  return [box, text];
}

/** a CJK character (or other wide one) takes about its font size; anything else about half of it */
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|[\ud840-\ud8bf][\udc00-\udfff]/;

const charWidth = (ch: string, fontSize: number) => (WIDE.test(ch) ? fontSize : fontSize * 0.55);
/** how wide a line of text is drawn, as near as can be told without a canvas */
export const textWidth = (line: string, fontSize: number) => [...line].reduce((n, ch) => n + charWidth(ch, fontSize), 0);

/** the words broken into lines that fit `width` (as near as can be told without a canvas); words are not split */
export function wrapText(words: string, width: number, fontSize: number): string {
  if (width <= 0) return words;
  const widthOf = (ch: string) => charWidth(ch, fontSize);
  return words.split("\n").map((line) => {
    const out: string[] = [];
    let current = "", used = 0;
    // a run of Latin letters or digits stays together; every other character may start a line
    for (const piece of line.match(/[A-Za-z0-9.,'’!?:;()\-]+|\s|./gsu) ?? []) {
      const w = [...piece].reduce((n, ch) => n + widthOf(ch), 0);
      if (used + w > width && current.trim()) {
        out.push(current.replace(/\s+$/, ""));
        current = piece.trim() ? piece : "";
        used = current ? w : 0;
      } else {
        current += piece;
        used += w;
      }
    }
    out.push(current);
    return out.join("\n");
  }).join("\n");
}

/** the .excalidraw file itself */
export const excalidrawFile = (scene: { elements: unknown[]; files: Record<string, ExcalidrawFileData> }, source: string) =>
  JSON.stringify({
    type: "excalidraw", version: 2, source,
    elements: scene.elements, appState: { viewBackgroundColor: "#ffffff", gridSize: null }, files: scene.files,
  });
