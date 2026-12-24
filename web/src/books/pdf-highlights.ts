import { withoutSpaces } from "../highlights/article-anchor";

/**
 * Where a PDF highlight's words are in a page's text (its text layer's, spaces taken out). A quote is cleaned as it is
 * selected (cleanPdfQuote: lines joined, spaces between Chinese characters dropped), so it is looked for without its
 * spaces, as the page's text is. Words going on from one page to the next are looked for as two parts: the start of
 * them up to the end of the first page, the rest at the top of the next.
 */
export interface PagePart {
  start: number;
  end: number;
  /** what is left of the words for the page after (none: they end here) */
  rest: string;
}

/** a page's text after a quote's start may still hold its number, or a footnote, before the next page */
const PAGE_TAIL = 80;
/** and before the rest of the quote, the next page may start with a running head or its number */
const PAGE_HEAD = 80;

/**
 * the fewest characters of words taken as going on over a page's end, or as their rest at the next page's top (or all
 * of a shorter rest): a character or two of other words there may just happen to be the same
 */
const SPILL_MIN = 4;

/** how much of the start of q is in text somewhere */
function longestStart(text: string, q: string): number {
  let lo = 0;
  let hi = q.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (text.includes(q.slice(0, mid))) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function placesOf(text: string, q: string): number[] {
  const at: number[] = [];
  for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + 1)) at.push(i);
  return at;
}

/**
 * The words on the page a highlight starts on: all of them (where they are more than once, the place nearest `near`,
 * how far down the page they were selected, 0 to 1), or the start of them running to the page's end. null when the
 * page does not have them.
 */
export function partOnStartPage(pageText: string, quote: string, near = 0): PagePart | null {
  const q = withoutSpaces(quote);
  if (!q) return null;
  const found = longestStart(pageText, q);
  if (found === 0) return null;
  if (found === q.length) {
    const target = near * pageText.length;
    const start = placesOf(pageText, q).reduce((best, i) => (Math.abs(i - target) < Math.abs(best - target) ? i : best));
    return { start, end: start + found, rest: "" };
  }
  // the start of the words, at the page's end: the rest is on the next page
  if (found < SPILL_MIN) return null;
  const start = pageText.lastIndexOf(q.slice(0, found));
  if (start + found < pageText.length - PAGE_TAIL) return null;
  return { start, end: start + found, rest: q.slice(found) };
}

/** the rest of a highlight's words, at the top of the page after: as much of them as it has */
export function partOnNextPage(pageText: string, rest: string): PagePart | null {
  const found = longestStart(pageText, rest);
  if (found === 0 || found < Math.min(SPILL_MIN, rest.length)) return null;
  const start = pageText.indexOf(rest.slice(0, found));
  if (start > PAGE_HEAD) return null;
  return { start, end: start + found, rest: rest.slice(found) };
}
