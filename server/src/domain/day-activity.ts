import { shiftDay, taipeiDayOf, type SpaceKind } from "@think/shared";

/**
 * What a day had (Taipei days): what the owner opened on it, with the highlights made and the notes written. 和 AI 一起回顧
 * goes over it. (Until 2026-12-25 it was also written into the inbox every morning: ADR 0102.)
 */

/** days of opened things kept, after which they are forgotten */
export const VIEWS_KEPT_DAYS = 60;
/** the hour (Taipei) a day may be gone over from, the morning after: until then it may still be going on */
const REVIEW_HOUR = 5;

/** what can be opened and so remembered */
export type ViewKind = "article" | "book" | "space";

type ArticlePlace =
  | { kind: "inbox"; skipped: boolean; daysLeft: number }
  /** kept: it was in the inbox when it was opened, and is in 文件 now. folderPath "": 未分類 */
  | { kind: "docs"; folderPath: string; kept: boolean }
  /** read in the inbox, and deleted since: an hour after it was skipped, or after its thirty days. url: its page's */
  | { kind: "gone"; skipped: boolean; url?: string };

export interface DayActivity {
  day: string;
  /** articles opened that day (文件 or the inbox), first opened first; where each is now */
  articles: { id: string; title: string; place: ArticlePlace }[];
  /** e-books opened, how far in now and when first opened that day (whole percents) */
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
