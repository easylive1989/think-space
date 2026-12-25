/**
 * Whether what was opened was really read (2026-12-25, Paul; docs/superpowers/specs/2026-12-25-review-only-read-design.md):
 * 和 AI 一起回顧 goes over only that. A guess, from how long it was in front of the owner that day and how far in they
 * got. What was highlighted that day counts whatever this says (the store's reads).
 */

/** characters of Chinese, Japanese and Korean, and words of anything else, read in a minute */
const CJK_PER_MINUTE = 500;
const WORDS_PER_MINUTE = 230;
/** an article: this much of the time it takes to read, between these two, and this far down it */
const ARTICLE_SHARE = 0.4;
const ARTICLE_MIN_S = 10;
const ARTICLE_MAX_S = 180;
const ARTICLE_REACH = 0.7;
/** a book or a PDF */
const PAGED_S = 60;
const SPACE_S = 30;
/** no more of an article than this is looked at: past it the time asked for is the most already */
const TEXT_MAX = 200_000;

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/g;

/** the seconds an article's words take to read: markdown or HTML, its marks, addresses and style sheets left out */
export function readingSeconds(body: string): number {
  // (a page's style sheets come first, and may be longer than its words; every pattern takes time as the text is long)
  const words = body.replace(/<(style|script)\b[\s\S]*?(?:<\/\1>|$)/gi, " ").slice(0, TEXT_MAX)
    .replace(/<[^<>]*>/g, " ")
    .replace(/\]\([^()\s]*\)/g, "] ")
    .replace(/https?:\/\/\S+/g, " ");
  const cjk = words.match(CJK)?.length ?? 0;
  const others = words.replace(CJK, " ").match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0;
  return (cjk / CJK_PER_MINUTE + others / WORDS_PER_MINUTE) * 60;
}

/** how much of a day one thing had */
export interface ReadSoFar {
  /** in front of the owner, in all */
  seconds: number;
  /** the furthest they got (0 to 1), and where they were when it was first opened that day; undefined: not said */
  reach?: number;
  from?: number;
  /** a board changed on its page */
  edited?: boolean;
  /** a video or an audio without its transcript, played: how long it is, in seconds */
  length?: number;
}

/** what it is; an article's words, or paged for one that is a PDF */
export type Readable = { kind: "book" } | { kind: "space" } | { kind: "article"; paged: true } | { kind: "article"; paged: false; body: string };

export function wasRead(what: Readable, { seconds, reach = 0, from, edited, length }: ReadSoFar): boolean {
  if (what.kind === "space") return edited === true || seconds >= SPACE_S;
  const movedOn = from !== undefined && reach > from;
  if (what.kind === "book") return seconds >= PAGED_S && movedOn;
  if (what.paged) return seconds >= PAGED_S && (movedOn || reach >= 1);
  if (seconds < ARTICLE_MIN_S || (length === undefined && reach < ARTICLE_REACH)) return false;
  return seconds >= Math.min(ARTICLE_MAX_S, (length ?? readingSeconds(what.body)) * ARTICLE_SHARE);
}
