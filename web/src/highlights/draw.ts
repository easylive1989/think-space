import type { ArticleLocator, HighlightColor, HighlightItem } from "@think/shared";
import { anchorQuote, articleText } from "./article-anchor";
import type { Painter } from "./paint";

/** a highlight made in an article, as much of it as drawing it takes */
export interface DrawnHighlight { id: string; quote: string; color: HighlightColor; locator: ArticleLocator }

/** those of `items` that are drawn in the article */
export const drawnHighlights = (items: readonly HighlightItem[], articleId: string): DrawnHighlight[] =>
  items.flatMap(({ highlight: h }) => (h.locator?.kind === "article" && h.doc?.id === articleId
    ? [{ id: h.id, quote: h.quote, color: h.color, locator: h.locator }] : []));

/** draws highlights over an article's words (`root`): where each is, and those whose words it no longer has */
export function drawHighlights(root: Node, highlights: readonly DrawnHighlight[], painter: Painter) {
  const ranges = new Map<string, Range[]>();
  const missing = new Set<string>();
  // (its text is read only when it has highlights to find in it)
  const text = highlights.length > 0 ? articleText(root) : null;
  if (text) for (const h of highlights) {
    const span = anchorQuote(text.text, h.quote, h.locator);
    if (!span) { missing.add(h.id); continue; }
    const range = text.range(span.start, span.end);
    ranges.set(h.id, [range]);
    painter.set(h.id, h.color, [range]);
  }
  return { ranges, missing };
}
