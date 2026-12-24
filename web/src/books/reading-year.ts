import { compareNames } from "../i18n/format";
import type { ShelfItem } from "./shelf-sections";

/**
 * How many books were read in a year, as the 書庫's year card shows it: a book counts in the month it was finished
 * (BookRecord.finishedMonth, filled in by hand); an e-book on its own has no such month and is never counted
 */

/** a month of a year; month is 1 to 12 */
export interface YearMonth { year: number; month: number }

/** what ?finished= picks: the books finished in a year, or in one month of it */
export interface Finished { year: number; month?: number }

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const TAIPEI_MS = 8 * 3600_000;

/** the month a moment falls in, in Taipei (which has no daylight saving) */
export function taipeiMonthOf(ms: number): YearMonth {
  const d = new Date(ms + TAIPEI_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

/** the month a book on the shelf was finished, when it has a right one */
function finishedMonth(item: ShelfItem): YearMonth | null {
  if (item.kind === "file") return null;
  const m = MONTH_RE.exec(item.book.finishedMonth ?? "");
  return m ? { year: Number(m[1]), month: Number(m[2]) } : null;
}

/** a book started and not finished: some way into it (by hand, or in the reader) and no month it was finished */
function isReading(item: ShelfItem): boolean {
  const fraction = (f: number | undefined) => f !== undefined && f > 0 && f < 1;
  if (item.kind === "file") return fraction(item.book.progress?.fraction);
  if (item.book.finishedMonth || item.book.percent >= 100) return false;
  return (item.book.percent > 0) || (item.kind === "linked" && fraction(item.file.progress?.fraction));
}

/**
 * the years the card can show, oldest first: from the first year a book was finished in to this one (or the last, if a
 * month was written ahead); none when no book has a month, and then there is no card
 */
export function readingYears(items: ShelfItem[], now: YearMonth): number[] {
  const years = items.map(finishedMonth).filter((m): m is YearMonth => m !== null).map((m) => m.year);
  if (years.length === 0) return [];
  const first = Math.min(...years);
  const last = Math.max(now.year, ...years);
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

export interface YearStats {
  year: number;
  total: number;
  /** how many were finished each month, January first */
  months: number[];
  /** the months of this year still to come */
  future: boolean[];
  /** how many the year before (null when it is before the first year a book was finished in) */
  previous: number | null;
  /** this year only: how many last year by this month */
  sameTime: number | null;
  /** how many books are being read now */
  reading: number;
}

export function yearStats(items: ShelfItem[], year: number, now: YearMonth): YearStats {
  const months = new Array<number>(12).fill(0);
  const before = new Array<number>(12).fill(0);
  let earliest = Infinity;
  for (const item of items) {
    const m = finishedMonth(item);
    if (!m) continue;
    earliest = Math.min(earliest, m.year);
    if (m.year === year) months[m.month - 1]!++;
    if (m.year === year - 1) before[m.month - 1]!++;
  }
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const previous = year - 1 >= earliest ? sum(before) : null;
  return {
    year,
    total: sum(months),
    months,
    future: months.map((_, i) => year > now.year || (year === now.year && i + 1 > now.month)),
    previous,
    sameTime: previous !== null && year === now.year ? sum(before.slice(0, now.month)) : null,
    reading: items.filter(isReading).length,
  };
}

/** the books finished in a year or a month, the most recently finished first (by title when the same month) */
export function finishedIn(items: ShelfItem[], pick: Finished): ShelfItem[] {
  return items
    .map((item) => ({ item, m: finishedMonth(item) }))
    .filter(({ m }) => m !== null && m.year === pick.year && (pick.month === undefined || m.month === pick.month))
    .sort((a, b) => b.m!.month - a.m!.month || compareNames(a.item.book.title, b.item.book.title))
    .map(({ item }) => item);
}

/** ?finished= as a year (2026) or a month (2026-08); anything else is nothing */
export function parseFinished(value: string | null): Finished | null {
  if (!value) return null;
  if (/^\d{4}$/.test(value)) return { year: Number(value) };
  const m = MONTH_RE.exec(value);
  return m ? { year: Number(m[1]), month: Number(m[2]) } : null;
}

/** a pick written back for ?finished= */
export const finishedParam = (pick: Finished): string =>
  pick.month === undefined ? String(pick.year) : `${pick.year}-${String(pick.month).padStart(2, "0")}`;
