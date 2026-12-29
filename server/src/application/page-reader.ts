import type { ClipNote } from "@think/shared";

export type ImportErrorCode =
  | "invalid_url" | "blocked_address" | "fetch_failed" | "timeout" | "too_large" | "not_html" | "no_content" | "no_feed"
  /** the server is reading too many pages right now (parse-worker.ts's PARSER_SLOTS): try again later */
  | "busy";

/** a page could not be saved as an article; nothing was written */
export class ImportError extends Error {
  constructor(public code: ImportErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

/** a web page read for the reading area: its readable text as markdown */
export interface ReadPage {
  /** where the page ended up, after redirects */
  url: string;
  /** empty when the page names none */
  title: string;
  markdown: string;
  /** what reading the page noticed: x_unrecognized, an X post not picked out of the page (X changed its markup?) */
  note?: ClipNote;
}

/** fetches a page off the public internet and pulls out its article; throws ImportError */
export interface PageReader {
  read(url: string): Promise<ReadPage>;
}

/** a page the owner's browser has drawn (logged in, past a paywall, after its scripts ran), sent to be saved */
interface ClipInput {
  /** the address it is known by (pageAddress) */
  url: string;
  html: string;
  /** true: html is a piece the owner selected, kept whole; false: the whole page, its article picked out */
  selection: boolean;
}

/** pulls the readable text out of a page sent from the browser, fetching nothing; throws ImportError */
export interface PageClipper {
  /** title is empty when the page names none (always for a selection) */
  clip(input: ClipInput): Promise<{ title: string; markdown: string; note?: ClipNote }>;
}

/** the address a page is known by: no #fragment, and an http(s) URL; undefined for anything else */
export function pageAddress(url: string): string | undefined {
  let u: URL;
  try { u = new URL(url.trim()); } catch { return undefined; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
  if (u.username || u.password || !u.hostname) return undefined;
  u.hash = "";
  return u.href;
}
