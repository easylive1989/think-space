/**
 * The width of a column at the right of the reading area, dragged at its left edge on a wide screen (shell/EdgeDivider):
 * 被提到、大綱 beside the article, and AI 生成. Each keeps its own width on this device, drawn as a CSS variable on the
 * document (styles.css clamps it again for a narrower window).
 */
export interface EdgeColumn {
  /** localStorage */
  key: string;
  /** the CSS variable on the document */
  cssVar: string;
  initial: number;
  min: number;
  max: number;
}

/** 被提到、提到、畫線、大綱 beside the article */
export const READER_SIDE_COLUMN: EdgeColumn = { key: "think.readerSideWidth", cssVar: "--reader-side-width", initial: 280, min: 220, max: 560 };
/** AI 生成 beside the article */
export const AGENT_COLUMN: EdgeColumn = { key: "think.agentWidth", cssVar: "--agent-width", initial: 400, min: 320, max: 800 };

/** what the article always keeps beside the column, while it is dragged */
export const MIN_BESIDE = 480;

/** the width the column is drawn at; `most` is what the page beside it leaves it */
export const clampEdgeWidth = (column: EdgeColumn, width: number, most = Infinity) =>
  Math.round(Math.max(column.min, Math.min(width, column.max, most)));

export function readEdgeWidth(column: EdgeColumn, storage: Pick<Storage, "getItem"> | null): number {
  try {
    const saved = Number(storage?.getItem(column.key) ?? NaN);
    return Number.isFinite(saved) && saved > 0 ? clampEdgeWidth(column, saved) : column.initial;
  } catch {
    return column.initial;
  }
}

export function saveEdgeWidth(column: EdgeColumn, storage: Pick<Storage, "setItem" | "removeItem"> | null, width: number): void {
  try {
    if (width === column.initial) storage?.removeItem(column.key);
    else storage?.setItem(column.key, String(Math.round(width)));
  } catch {
    // a private window: kept for this page only
  }
}

export function showEdgeWidth(column: EdgeColumn, width: number): void {
  document.documentElement.style.setProperty(column.cssVar, `${width}px`);
}
