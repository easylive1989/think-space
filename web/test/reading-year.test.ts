import { describe, expect, it } from "vitest";
import type { EbookRecord, BookRecord } from "@think/shared";
import { shelfItems } from "../src/books/shelf-sections";
import { finishedIn, parseFinished, readingYears, taipeiMonthOf, yearStats } from "../src/books/reading-year";

const ebook = (id: string, over: Partial<EbookRecord> = {}): EbookRecord => ({
  id, title: id, format: "epub", bytes: 1, sha256: id, version: 1, createdAt: 100, updatedAt: 100, ...over,
});
const paper = (id: string, over: Partial<BookRecord> = {}): BookRecord => ({
  id, title: id, percent: 0, version: 1, createdAt: 100, updatedAt: 100, ...over,
});
const done = (id: string, month: string, over: Partial<BookRecord> = {}) => paper(id, { percent: 100, finishedMonth: month, ...over });
const now = { year: 2026, month: 8 };

describe("a year of reading", () => {
  it("counts the books finished each month of the year, months still to come marked", () => {
    const items = shelfItems([], [done("a", "2026-03"), done("b", "2026-03"), done("c", "2026-07"), done("d", "2025-03"), paper("e")]);
    const stats = yearStats(items, 2026, now);
    expect(stats.total).toBe(3);
    expect(stats.months).toEqual([0, 0, 2, 0, 0, 0, 1, 0, 0, 0, 0, 0]);
    expect(stats.future).toEqual([false, false, false, false, false, false, false, false, true, true, true, true]);
    expect(yearStats(items, 2025, now).future.every((f) => !f)).toBe(true);
  });

  it("compares this year with last year up to this month, and with the whole of it", () => {
    const items = shelfItems([], [done("a", "2026-02"), done("b", "2025-01"), done("c", "2025-08"), done("d", "2025-11")]);
    expect(yearStats(items, 2026, now)).toMatchObject({ previous: 3, sameTime: 2 });
    // a past year is only compared with the one before it
    expect(yearStats(items, 2025, now)).toMatchObject({ previous: null, sameTime: null });
    expect(yearStats(shelfItems([], [done("a", "2024-01"), done("b", "2025-01")]), 2025, now)).toMatchObject({ previous: 1, sameTime: null });
  });

  it("knows the books being read: started, not finished", () => {
    const items = shelfItems(
      [ebook("f1", { progress: { locator: { kind: "epub", cfi: "x" }, fraction: 0.3 } }), ebook("f2", { progress: { locator: { kind: "epub", cfi: "x" }, fraction: 1 } }), ebook("f3"),
        ebook("f4", { progress: { locator: { kind: "epub", cfi: "x" }, fraction: 0.5 } })],
      [paper("p1", { percent: 40 }), done("p2", "2026-01"), paper("p3"), paper("p4", { bookId: "f4" })],
    );
    expect(yearStats(items, 2026, now).reading).toBe(3);
  });

  it("has a year for every year a book was finished in, and this one; none when no book has a month", () => {
    const items = shelfItems([], [done("a", "2023-05"), done("b", "2025-01"), done("c", "bad")]);
    expect(readingYears(items, now)).toEqual([2023, 2024, 2025, 2026]);
    expect(readingYears(shelfItems([ebook("x")], [paper("y")]), now)).toEqual([]);
  });

  it("lists the books of a year or a month, the most recently finished first", () => {
    const items = shelfItems([], [done("a", "2026-03"), done("b", "2026-07"), done("c", "2026-03", { title: "aa" }), done("d", "2025-07")]);
    expect(finishedIn(items, { year: 2026 }).map((i) => i.book.id)).toEqual(["b", "a", "c"]);
    expect(finishedIn(items, { year: 2026, month: 3 }).map((i) => i.book.id)).toEqual(["a", "c"]);
  });

  it("reads ?finished= as a year or a month, nothing else", () => {
    expect(parseFinished("2026")).toEqual({ year: 2026 });
    expect(parseFinished("2026-08")).toEqual({ year: 2026, month: 8 });
    expect(parseFinished("2026-13")).toBeNull();
    expect(parseFinished("abc")).toBeNull();
    expect(parseFinished(null)).toBeNull();
  });

  it("takes this month in Taipei", () => {
    expect(taipeiMonthOf(Date.parse("2026-12-31T17:00:00Z"))).toEqual({ year: 2027, month: 1 });
    expect(taipeiMonthOf(Date.parse("2026-08-15T00:00:00Z"))).toEqual({ year: 2026, month: 8 });
  });
});
