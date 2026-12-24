import { describe, expect, it } from "vitest";
import type { EbookRecord, BookRecord } from "@think/shared";
import { categoriesOf, categoryChips, matchesSearch, readTime, searchWords, shelfItems, shelfSections, UNSORTED } from "../src/books/shelf-sections";

const ebook = (id: string, over: Partial<EbookRecord> = {}): EbookRecord => ({
  id, title: id, format: "epub", bytes: 1, sha256: id, version: 1, createdAt: 100, updatedAt: 100, ...over,
});
const paper = (id: string, over: Partial<BookRecord> = {}): BookRecord => ({
  id, title: id, percent: 0, version: 1, createdAt: 100, updatedAt: 100, ...over,
});

describe("the shelf's sections", () => {
  it("follow the owner's order of categories, ones not in it after (most books first), 未分類 last", () => {
    const items = shelfItems([ebook("e1", { category: "投資" }), ebook("e2")],
      [paper("p1", { category: "心理" }), paper("p2", { category: "投資" }), paper("p3", { category: "舊" }), paper("p4", { category: "投資" })]);
    expect(shelfSections(items, ["心理", "空的", "投資"]).map((s) => [s.category, s.items.length]))
      .toEqual([["心理", 1], ["投資", 3], ["舊", 1], [UNSORTED, 1]]);
  });

  it("are chips in the owner's order, an empty category with 0, 未分類 last when it has books", () => {
    const items = shelfItems([ebook("e2")], [paper("p1", { category: "心理" })]);
    expect(categoryChips(["空的", "心理"], shelfSections(items, ["空的", "心理"])))
      .toEqual([{ name: "空的", count: 0 }, { name: "心理", count: 1 }, { name: UNSORTED, count: 1 }]);
    expect(categoryChips(["心理"], shelfSections(shelfItems([], [paper("p1", { category: "心理" })]), ["心理"])))
      .toEqual([{ name: "心理", count: 1 }]);
  });

  it("put e-books and books without a file of one category together, most books first, 未分類 last", () => {
    const sections = shelfSections(shelfItems(
      [ebook("e1", { category: "投資" }), ebook("e2"), ebook("e3", { category: "心理" })],
      [paper("p1", { category: "投資" }), paper("p2", { category: "  " }), paper("p3", { category: "心理" }), paper("p4", { category: "投資" })],
    ));
    expect(sections.map((s) => [s.category, s.items.length])).toEqual([["投資", 3], ["心理", 2], [UNSORTED, 2]]);
    expect(sections[0]!.items.map((i) => i.kind).sort()).toEqual(["file", "listed", "listed"]);
  });

  it("keep 未分類 last even when it has the most books, and go by name when as many", () => {
    const sections = shelfSections(shelfItems([ebook("a"), ebook("b"), ebook("c")], [paper("x", { category: "軟體" }), paper("y", { category: "心理" })]));
    expect(sections.map((s) => s.category)).toEqual(["心理", "軟體", UNSORTED].sort((a, b) =>
      a === UNSORTED ? 1 : b === UNSORTED ? -1 : a.localeCompare(b, "zh-Hant")));
    expect(sections.at(-1)!.category).toBe(UNSORTED);
  });

  it("list the most recently read first: an e-book by when it was opened, a book without a file by the month it was finished", () => {
    const items = shelfItems(
      [ebook("opened", { readAt: Date.parse("2026-10-20T00:00:00+08:00") }), ebook("added", { createdAt: Date.parse("2026-01-01T00:00:00+08:00") })],
      [paper("oct", { finishedMonth: "2026-10" }), paper("nov", { finishedMonth: "2026-11" }), paper("reading", { updatedAt: Date.parse("2026-06-01T00:00:00+08:00") })],
    );
    expect(shelfSections(items)[0]!.items.map((i) => i.book.id)).toEqual(["nov", "opened", "oct", "reading", "added"]);
  });

  it("go by title when read at the same time", () => {
    const items = shelfItems([], [paper("b", { title: "乙", finishedMonth: "2026-10" }), paper("a", { title: "甲", finishedMonth: "2026-10" })]);
    expect(shelfSections(items)[0]!.items.map((i) => i.book.id)).toEqual(["a", "b"].sort((x, y) =>
      (x === "a" ? "甲" : "乙").localeCompare(y === "a" ? "甲" : "乙", "zh-Hant")));
  });

  it("tell a finished month in Taipei time", () => {
    expect(readTime({ kind: "listed", book: paper("p", { finishedMonth: "2026-03" }) })).toBe(Date.parse("2026-02-28T16:00:00Z"));
    expect(readTime({ kind: "listed", book: paper("p", { updatedAt: 7 }) })).toBe(7);
    expect(readTime({ kind: "file", book: ebook("e", { readAt: 9 }) })).toBe(9);
  });

  it("offer every category used, once, without 未分類", () => {
    expect(categoriesOf(shelfItems([ebook("e", { category: "心理" })], [paper("p", { category: "心理" }), paper("q", { category: "投資" }), paper("r")])))
      .toEqual(["心理", "投資"].sort((a, b) => a.localeCompare(b, "zh-Hant")));
  });

  it("show a book given a file once: its e-book under its own category, read as late as either says", () => {
    const items = shelfItems(
      [ebook("e1", { category: "別的", title: "檔案裡的書名", readAt: Date.parse("2026-12-01T00:00:00+08:00") }), ebook("e2")],
      [paper("p1", { category: "投資", bookId: "e1", finishedMonth: "2026-01" }), paper("p2", { bookId: "gone" })],
    );
    expect(items.map((i) => [i.kind, i.book.id])).toEqual([["file", "e2"], ["linked", "p1"], ["listed", "p2"]]);
    const linked = items.find((i) => i.kind === "linked")!;
    expect(linked.kind === "linked" && linked.file.id).toBe("e1");
    expect(shelfSections(items).map((s) => s.category)).toEqual(["投資", UNSORTED]);
    expect(readTime(linked)).toBe(Date.parse("2026-12-01T00:00:00+08:00"));
  });
});

describe("the shelf's search", () => {
  const items = shelfItems(
    [ebook("e1", { title: "Clean Code", author: "Robert C. Martin" })],
    [paper("p1", { title: "原子習慣", author: "James Clear" }), paper("p2", { title: "被討厭的勇氣", author: "岸見一郎" })],
  );
  const found = (query: string) => items.filter((i) => matchesSearch(i, searchWords(query))).map((i) => i.book.id);

  it("finds a book by part of its title or its author, in any case", () => {
    expect(found("習慣")).toEqual(["p1"]);
    expect(found("clean")).toEqual(["e1"]);
    expect(found("ROBERT")).toEqual(["e1"]);
    expect(found("岸見")).toEqual(["p2"]);
  });

  it("wants every word, from the title or the author", () => {
    expect(found("clean martin")).toEqual(["e1"]);
    expect(found("clean clear")).toEqual([]);
    expect(found("原子 james")).toEqual(["p1"]);
  });

  it("reads full-width letters as half-width, and a blank search as every book", () => {
    expect(found("ＣＬＥＡＮ")).toEqual(["e1"]);
    expect(found("   ")).toEqual(["e1", "p1", "p2"]);
    expect(searchWords("  a  b ")).toEqual(["a", "b"]);
  });

  it("goes by a book's own name when it was given a file", () => {
    const linked = shelfItems([ebook("f", { title: "file name" })], [paper("b", { title: "書的名字", bookId: "f" })]);
    expect(linked.filter((i) => matchesSearch(i, searchWords("名字"))).map((i) => i.book.id)).toEqual(["b"]);
    expect(linked.filter((i) => matchesSearch(i, searchWords("file"))).length).toBe(0);
  });
});
