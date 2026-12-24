import type { HighlightItem } from "@think/shared";
import type { SearchTarget } from "../search/SearchResults";

/**
 * Where a highlight's 打開出處 goes: its book or article, at the highlight when it was made there; nowhere when it is
 * from neither, or from one deleted since.
 */
export function highlightSource(item: HighlightItem): SearchTarget | undefined {
  const { doc, highlight } = item;
  if (!doc || doc.deleted) return undefined;
  const at = highlight.locator ? { at: highlight.id } : {};
  return doc.kind === "book" ? { bookId: doc.id, ...at } : { articleId: doc.id, ...at };
}
