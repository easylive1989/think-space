import { articleParts } from "./article-history";
import { markdownAsText } from "./markdown-text";

/**
 * AI 逐段大意 (2026-12-09, docs/superpowers/specs/2026-12-09-brief-sections-design.md): with AI 簡介, the gist of each
 * part of a long article (a podcast's or a video's transcript, a few minutes a part), shown beside the part on a wide
 * page and over it on a narrow one. Not the article's words: found again by the words its part starts with.
 */

/** an article shorter than this, or of fewer blocks, has no parts worth a gist */
export const GIST_MIN_CHARS = 1500;
export const GIST_MIN_BLOCKS = 4;
/** at most this many parts */
export const GIST_MAX = 40;
export const GIST_TITLE_MAX = 40;
export const GIST_TEXT_MAX = 200;
/** how many characters of a part's first block find it again */
export const GIST_ANCHOR = 40;

/** one part's gist */
export interface BriefSection {
  /** a short heading */
  title: string;
  /** a sentence or two */
  gist: string;
  /** the first words of the block it starts at (gistWords), to find it in the article as drawn */
  anchor: string;
  /** a transcript's: when the part starts (as written, 1:45) */
  at?: string;
}

/** an article's gists: who wrote them and when (later edits may lose some of their places) */
export interface BriefSections {
  model: string;
  at: number;
  sections: BriefSection[];
}

/** a block of markdown (what a blank line ends), its words and, in a transcript, when it starts */
export interface GistBlock { text: string; words: string; at?: string }

/** words as compared: NFKC, without spaces */
export const gistWords = (s: string): string => s.normalize("NFKC").replace(/\s+/g, "");

const TIME = /^\*\*(\d+(?::\d{2}){1,2})\*\*/;

/** the article's blocks (an HTML article has none) */
export function gistBlocks(body: string): GistBlock[] {
  return articleParts(body).flatMap((part) => {
    const text = part.trim();
    if (!text) return [];
    const words = markdownAsText(text).trim();
    if (!words) return [];
    const at = TIME.exec(text)?.[1];
    return [{ text, words, ...(at ? { at } : {}) }];
  });
}

/** whether an article is long enough for gists of its parts (a markdown one only: not HTML or PDF) */
export function wantsGists(body: string, format?: "html" | "pdf"): boolean {
  if (format) return false;
  const blocks = gistBlocks(body);
  return blocks.length >= GIST_MIN_BLOCKS && blocks.reduce((n, b) => n + b.words.length, 0) >= GIST_MIN_CHARS;
}

/** what finds a block again */
export const gistAnchor = (b: GistBlock): string => gistWords(b.words).slice(0, GIST_ANCHOR);

/**
 * Where each gist's part starts among `blocks` (the words of the article's top-level elements, in order), or -1 when
 * its words are gone. In order: a part is looked for only after the one before it.
 */
export function placeGists(sections: readonly Pick<BriefSection, "anchor">[], blocks: readonly string[]): number[] {
  const words = blocks.map(gistWords);
  let from = 0;
  return sections.map(({ anchor }) => {
    if (!anchor) return -1;
    const head = anchor.slice(0, 24);
    for (let i = from; i < words.length; i++) {
      const w = words[i]!;
      if (w.startsWith(head) || (w.length >= 8 && head.startsWith(w))) {
        from = i + 1;
        return i;
      }
    }
    return -1;
  });
}
