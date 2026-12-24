import type { ArticleSummary, EbookSummary, ElementSummary, HighlightSummary, SpaceTargetSummary } from "./links";
import type { SpaceKind } from "./model";

export interface Snippet {
  text: string;
  /** [start, end) in `text`, UTF-16, sorted and non-overlapping */
  highlights: [number, number][];
}

export interface ElementHit {
  element: SpaceTargetSummary;
  snippet: Snippet;
  relations: { mentions: ElementSummary[]; mentionedBy: ElementSummary[]; arrows: ElementSummary[] };
}

export interface SpaceHit {
  id: string; name: string;
  /** absent: a free board (自由白板) */
  kind?: SpaceKind;
}

/** an article whose title or body matches; visitors never get any */
export interface ArticleHit { article: ArticleSummary; snippet: Snippet }

/** a book whose title or author matches (not its contents); visitors never get any */
export interface EbookHit { book: EbookSummary; author?: string }

/** a highlight whose quote, book's or article's name, where or source matches; visitors never get any */
export interface HighlightHit { highlight: HighlightSummary; snippet: Snippet }

/** highlights' cards are not among `elements`: each highlight is one hit of `highlights` */
export interface SearchResult {
  query: string; spaces: SpaceHit[]; articles: ArticleHit[]; books: EbookHit[]; highlights: HighlightHit[]; elements: ElementHit[];
}
