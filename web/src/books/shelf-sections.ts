import type { EbookRecord, BookRecord } from "@think/shared";
import { compareNames } from "../i18n/format";
import { t } from "../i18n";

/**
 * one book on the shelf: an e-book; a book without a file; or one given a file later, shown as one (its name, category
 * and cover first, the e-book for reading)
 */
export type ShelfItem = { kind: "file"; book: EbookRecord } | { kind: "listed"; book: BookRecord }
  | { kind: "linked"; book: BookRecord; file: EbookRecord };

export interface ShelfSection { category: string; items: ShelfItem[] }

/** where books without a category go (its section, chip and the key it is filed under); always the last section */
export const UNSORTED = "";

/** a category as the shelf names it: 未分類 for the books without one, in the page's language */
export const categoryLabel = (category: string) => (category === UNSORTED ? t("books.uncategorized") : category);

const categoryOf = (item: ShelfItem) => item.book.category?.trim() || UNSORTED;

/** the start of a month (YYYY-MM) in Taipei */
const monthStart = (month: string) => Date.parse(`${month}-01T00:00:00+08:00`);

/**
 * when it was last read, as the shelf sorts by it: an e-book when it was last opened (else added); a book without a
 * file the month it was finished (else when it was last changed)
 */
export function readTime(item: ShelfItem): number {
  if (item.kind === "file") return item.book.readAt ?? item.book.createdAt;
  const finished = item.book.finishedMonth ? monthStart(item.book.finishedMonth) : NaN;
  const listed = Number.isNaN(finished) ? item.book.updatedAt : finished;
  return item.kind === "linked" ? Math.max(listed, item.file.readAt ?? 0) : listed;
}

const byName = compareNames;

/** an e-book a book without a file was given is that book (one with a file no longer there is without one again) */
export function shelfItems(books: EbookRecord[], listed: BookRecord[]): ShelfItem[] {
  const byId = new Map(books.map((b) => [b.id, b]));
  const linked = new Set(listed.map((b) => b.bookId).filter((id): id is string => !!id && byId.has(id)));
  return [
    ...books.filter((b) => !linked.has(b.id)).map((book) => ({ kind: "file" as const, book })),
    ...listed.map((book): ShelfItem => {
      const file = book.bookId ? byId.get(book.bookId) : undefined;
      return file ? { kind: "linked", book, file } : { kind: "listed", book };
    }),
  ];
}

/**
 * A section a category: in the owner's order (`order`, the categories' names), then any not in it with the most books
 * first (by name when as many), 未分類 last; within one, the most recently read first (by title when the same). A
 * category without books has no section.
 */
export function shelfSections(items: ShelfItem[], order: readonly string[] = []): ShelfSection[] {
  const groups = new Map<string, ShelfItem[]>();
  for (const item of items) {
    const key = categoryOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const sections = [...groups].map(([category, list]) => ({
    category,
    items: list.sort((a, b) => readTime(b) - readTime(a) || byName(a.book.title, b.book.title)),
  }));
  const place = new Map(order.map((name, i) => [name, i]));
  const rank = (s: ShelfSection) => (s.category === UNSORTED ? order.length + 1 : place.get(s.category) ?? order.length);
  return sections.sort((a, b) =>
    rank(a) - rank(b) || b.items.length - a.items.length || byName(a.category, b.category));
}

/** a chip of the shelf: a category and how many books it has */
export interface CategoryChip { name: string; count: number }

/** every category as a chip, in the shelf's order: one without books too (0), and 未分類 last when it has books */
export function categoryChips(order: readonly string[], sections: readonly ShelfSection[]): CategoryChip[] {
  const counts = new Map(sections.map((s) => [s.category, s.items.length]));
  const named = new Set(order);
  return [
    ...order.map((name) => ({ name, count: counts.get(name) ?? 0 })),
    ...sections.filter((s) => s.category !== UNSORTED && !named.has(s.category)).map((s) => ({ name: s.category, count: s.items.length })),
    ...(counts.has(UNSORTED) ? [{ name: UNSORTED, count: counts.get(UNSORTED)! }] : []),
  ];
}

/** every category used, as the add box offers them (未分類 is not one) */
export const categoriesOf = (items: ShelfItem[]): string[] =>
  [...new Set(items.map((i) => i.book.category?.trim()).filter((c): c is string => !!c))].sort(byName);

/** text as the shelf's search compares it: full-width letters and digits as half-width, any case as lower */
const folded = (text: string) => text.normalize("NFKC").toLowerCase();

/** the words of a search, each to be found in the title or the author; none when it is blank */
export const searchWords = (query: string): string[] => folded(query).split(/\s+/).filter(Boolean);

/** whether a book is one the search is for: every word in its title or its author (by its own name, as the shelf shows it) */
export function matchesSearch(item: ShelfItem, words: string[]): boolean {
  if (words.length === 0) return true;
  const text = folded(`${item.book.title}\n${item.book.author ?? ""}`);
  return words.every((word) => text.includes(word));
}
