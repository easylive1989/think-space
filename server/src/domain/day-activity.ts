import { shiftDay, taipeiDayOf, type SpaceKind } from "@think/shared";

/**
 * What a day had (Taipei days): what the owner read on it (domain/reading.ts), with the highlights made and the notes written. 和 AI 一起回顧
 * goes over it. (Until 2026-12-25 it was also written into the inbox every morning: ADR 0102.)
 */

/** days of opened things kept, after which they are forgotten */
export const VIEWS_KEPT_DAYS = 60;
/** the hour (Taipei) a day may be gone over from, the morning after: until then it may still be going on */
const REVIEW_HOUR = 5;

/** what can be opened and so remembered */
export type ViewKind = "article" | "book" | "space";

/** what a page says of it: opened, or read on since it last said */
export interface View {
  kind: ViewKind;
  id: string;
  /** in front of the owner since last said */
  seconds?: number;
  /** the furthest in they got (0 to 1) */
  reach?: number;
  /** where they were as the page opened it (0 to 1): a book or a PDF is read on from there */
  from?: number;
  /** how long its video or audio is, in seconds: played, and without a transcript to read */
  length?: number;
  /** a board changed on its page */
  edited?: boolean;
}

type ArticlePlace =
  | { kind: "inbox"; skipped: boolean; daysLeft: number }
  /** kept: it was in the inbox when it was opened, and is in 文件 now. folderPath "": 未分類 */
  | { kind: "docs"; folderPath: string; kept: boolean }
  /** read in the inbox, and deleted since: an hour after it was skipped, or after its thirty days. url: its page's */
  | { kind: "gone"; skipped: boolean; url?: string };

export interface DayActivity {
  day: string;
  /** articles read that day (文件 or the inbox), first opened first; where each is now */
  articles: { id: string; title: string; place: ArticlePlace }[];
  /** e-books read, how far in now and when first opened that day (whole percents) */
  books: { id: string; title: string; percent?: number; fromPercent?: number }[];
  spaces: { id: string; name: string; kind?: SpaceKind }[];
  /** highlights made that day, as they read in a mention */
  highlights: { id: string; quote: string; label: string }[];
  /** notes (文件's articles with no address) made or changed that day */
  notes: { id: string; title: string; made: boolean }[];
}

export const emptyActivity = (day: string): DayActivity => ({ day, articles: [], books: [], spaces: [], highlights: [], notes: [] });

export const isEmptyActivity = (a: DayActivity) =>
  a.articles.length + a.books.length + a.spaces.length + a.highlights.length + a.notes.length === 0;

/** the owner's choice, on every device */
export interface ReviewSettings {
  /** opening the site asks whether to review the day with the AI; off, what is opened is not remembered either */
  invite: boolean;
}
export const DEFAULT_REVIEW_SETTINGS: ReviewSettings = { invite: true };

/** a day as [its first moment, the next one's first moment) */
export function dayBounds(day: string): [number, number] {
  const start = Date.parse(`${day}T00:00:00+08:00`);
  return [start, start + 86_400_000];
}

/** the newest day over by now: yesterday, or from midnight to 5:00 still the day before it */
export const lastReviewDay = (now: number) => shiftDay(taipeiDayOf(now - REVIEW_HOUR * 3_600_000), -1);
