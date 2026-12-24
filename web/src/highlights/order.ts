import type { HighlightItem, HighlightLocator } from "@think/shared";

/**
 * An EPUB place as steps to compare in order: the numbers of where a CFI (or a range's start) points, ids in brackets
 * left out. Close enough to the book's own order to list its highlights (foliate-js's own compare is in the reader).
 */
function cfiSteps(cfi: string): number[] {
  const inner = cfi.replace(/^epubcfi\(|\)$/g, "");
  const [parent = "", start = ""] = inner.split(",");
  return (parent + start).replace(/\[[^\]]*\]/g, "").match(/\d+/g)?.map(Number) ?? [];
}

function compareSteps(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return a.length - b.length;
}

function compareLocators(a: HighlightLocator, b: HighlightLocator): number {
  if (a.kind === "pdf" && b.kind === "pdf") return a.page - b.page || (a.offset ?? 0) - (b.offset ?? 0);
  if (a.kind === "epub" && b.kind === "epub") return compareSteps(cfiSteps(a.cfi), cfiSteps(b.cfi));
  if (a.kind === "article" && b.kind === "article") return a.start - b.start;
  return 0;
}

/** a book's or article's highlights as they are read: those made in it by where they are, then those typed in by hand */
export function readingOrder(items: readonly HighlightItem[]): HighlightItem[] {
  return [...items].sort((x, y) => {
    const a = x.highlight.locator;
    const b = y.highlight.locator;
    if (a && b) return compareLocators(a, b) || x.highlight.createdAt - y.highlight.createdAt;
    if (a) return -1;
    if (b) return 1;
    return x.highlight.createdAt - y.highlight.createdAt;
  });
}
