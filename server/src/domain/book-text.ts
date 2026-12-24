import type { EbookFormat } from "@think/shared";

/**
 * A book's words, as the server reads them out of its file for the CLI and the Claude connector
 * (docs/superpowers/specs/2026-12-05-books-highlights-cli-mcp-design.md): a PDF page by page, an EPUB chapter by
 * chapter (its spine), each part's text with its paragraphs on lines of their own. Without their spaces the words are
 * what the reader shows, so a quote found here is found again there.
 */
export interface BookText {
  format: EbookFormat;
  /** pages (PDF) or chapters (EPUB), in order; part n is sections[n - 1] */
  sections: BookSection[];
  /** the book's table of contents: each entry's title, and the page or chapter it is at */
  toc: { title: string; at: number }[];
}
export interface BookSection {
  /** an EPUB chapter's name in the table of contents */
  title?: string;
  text: string;
}

/** at most this many characters in one answer, and the most an answer may ask for */
export const BOOK_READ_DEFAULT = 20_000;
export const BOOK_READ_MAX = 60_000;
/** at most this many places a search in a book lists */
export const BOOK_FIND_MAX = 50;

const SPACE = /\s/;
export const withoutSpaces = (s: string) => s.replace(/\s+/g, "");

/** where in `text` (with its spaces) the n-th character that is not a space is; text.length past the last */
function rawIndex(text: string, n: number): number {
  let seen = 0;
  for (let i = 0; i < text.length; i++) {
    if (SPACE.test(text[i]!)) continue;
    if (seen === n) return i;
    seen++;
  }
  return text.length;
}

/** a book's or an article's text in parts, without spaces, and where each part starts in that */
export function flatten(sections: readonly string[]): { flat: string; starts: number[] } {
  const starts: number[] = [];
  let flat = "";
  for (const s of sections) {
    starts.push(flat.length);
    flat += withoutSpaces(s);
  }
  return { flat, starts };
}

/** the part a place (without spaces) is in: 0-based */
function partAt(starts: readonly number[], at: number): number {
  let lo = 0;
  for (let i = 0; i < starts.length; i++) if (starts[i]! <= at) lo = i;
  return lo;
}

/** where words are in a text in parts: the part they start and end in (0-based) and their places in those parts, without spaces */
export interface FoundQuote {
  /** where they start, without spaces: in the whole text, and in its part */
  start: number;
  end: number;
  part: number;
  partStart: number;
  /** the part they end in, and where they end in it (excluding) */
  endPart: number;
  partEnd: number;
  /** the words as the text has them (spaces and line breaks too), parts joined by a line break */
  raw: string;
}

/**
 * Words in a text in parts, spaces not counted: where they are more than once, the first in part `near` (0-based),
 * else the first. Null when the text does not have them.
 */
export function findQuote(sections: readonly string[], quote: string, near?: number): FoundQuote | null {
  const q = withoutSpaces(quote);
  if (!q) return null;
  const { flat, starts } = flatten(sections);
  let first = -1;
  let chosen = -1;
  for (let i = flat.indexOf(q); i >= 0; i = flat.indexOf(q, i + 1)) {
    if (first < 0) first = i;
    if (near === undefined) break;
    if (partAt(starts, i) === near) { chosen = i; break; }
  }
  const start = chosen >= 0 ? chosen : first;
  if (start < 0) return null;
  const end = start + q.length;
  const part = partAt(starts, start);
  const endPart = partAt(starts, end - 1);
  const partStart = start - starts[part]!;
  const partEnd = end - starts[endPart]!;
  const pieces: string[] = [];
  for (let p = part; p <= endPart; p++) {
    const text = sections[p]!;
    const from = p === part ? rawIndex(text, partStart) : 0;
    const to = p === endPart ? rawIndex(text, partEnd - 1) + 1 : text.length;
    pieces.push(text.slice(from, to));
  }
  return { start, end, part, partStart, endPart, partEnd, raw: pieces.join("\n") };
}

/** places of words in a text in parts, spaces not counted: the part (0-based) and a little of the text around them */
export function findAll(sections: readonly string[], query: string, max: number): { part: number; snippet: string }[] {
  const q = withoutSpaces(query);
  if (!q) return [];
  const { flat, starts } = flatten(sections);
  const found: { part: number; snippet: string }[] = [];
  for (let i = flat.indexOf(q); i >= 0 && found.length < max; i = flat.indexOf(q, i + q.length)) {
    const part = partAt(starts, i);
    const text = sections[part]!;
    const local = i - starts[part]!;
    const from = rawIndex(text, Math.max(0, local - 40));
    const to = rawIndex(text, Math.min(withoutSpaces(text).length, local + q.length + 40) - 1) + 1;
    found.push({ part, snippet: text.slice(from, to).replace(/\s+/g, " ").trim() });
  }
  return found;
}

/** what one read of a book gives: parts from `from` on (1-based), up to `max` characters, and where to go on from */
export interface BookRead {
  parts: { n: number; title?: string; text: string; from?: number }[];
  /** where the next read starts (a part, and how far into it); null at the end of the book */
  next: { from: number; at?: number } | null;
}

/**
 * Parts of a book from part `from` (1-based) and `at` characters into it, until `max` characters: a part that does not
 * fit whole is cut there, and the next read starts where it was cut.
 */
export function readParts(book: BookText, from: number, at: number, max: number): BookRead {
  const parts: BookRead["parts"] = [];
  let room = max;
  let n = Math.max(1, from);
  let offset = Math.max(0, at);
  while (n <= book.sections.length && room > 0) {
    const s = book.sections[n - 1]!;
    const rest = s.text.slice(offset);
    const take = rest.slice(0, room);
    parts.push({ n, ...(s.title ? { title: s.title } : {}), text: take, ...(offset > 0 ? { from: offset } : {}) });
    room -= take.length;
    if (take.length < rest.length) return { parts, next: { from: n, at: offset + take.length } };
    n++;
    offset = 0;
  }
  return { parts, next: n <= book.sections.length ? { from: n } : null };
}
