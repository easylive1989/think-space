import type { EbookLocator, EbookRecord } from "@think/shared";

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** how much of a PDF is behind a place in it: whole pages before it, and how far down its own page */
export function pdfFraction(page: number, offset: number, pages: number): number {
  if (pages <= 0) return 0;
  return clamp((page - 1 + offset) / pages, 0, 1);
}

/**
 * The view shows the end of the book: its last pixels are on the screen (a pixel short counts, as a zoomed page's sizes
 * round), or the whole book fits. The top of the view never gets to the last page's foot, so the book is read to its
 * end only by this.
 */
export function atEnd(scrollTop: number, clientHeight: number, scrollHeight: number): boolean {
  if (clientHeight <= 0 || scrollHeight <= 0) return false;
  return scrollTop + clientHeight >= scrollHeight - 1;
}

/** how far down its page the top of the view is (0 at the page's top, never quite 1) */
export function pageOffset(scrollTop: number, pageTop: number, pageHeight: number): number {
  if (pageHeight <= 0) return 0;
  return clamp((scrollTop - pageTop) / pageHeight, 0, 0.999);
}

/** where a PDF opens: a passage asked for, else where it was left, else its first page */
export function startLocator(book: Pick<EbookRecord, "progress">, passage?: EbookLocator): Extract<EbookLocator, { kind: "pdf" }> {
  if (passage?.kind === "pdf") return passage;
  const left = book.progress?.locator;
  return left?.kind === "pdf" ? left : { kind: "pdf", page: 1 };
}

/**
 * One move of a pinch. pdf.js keeps its scale in hundredths, so moves too small to change it are carried over and
 * added to the next; the scale stays between min and max. `factor` is what to zoom by now (null: nothing yet).
 */
export function pinchStep(scale: number, carried: number, factor: number, min: number, max: number): { factor: number | null; carry: number } {
  const total = carried * factor;
  const next = clamp(scale * total, min, max);
  if (Math.round(next * 100) === Math.round(scale * 100)) return { factor: null, carry: next === scale * total ? total : 1 };
  return { factor: next / scale, carry: 1 };
}
