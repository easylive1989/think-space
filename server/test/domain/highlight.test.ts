import { describe, it, expect } from "vitest";
import type { HighlightDoc } from "@think/shared";
import { createHighlight, editHighlight, HIGHLIGHT_QUOTE_MAX, type DocFacts } from "../../src/domain/highlight";
import { DomainError } from "../../src/domain/errors";

const docs: Record<string, DocFacts> = { b1: { kind: "book", format: "pdf" }, e1: { kind: "book", format: "epub" }, a1: { kind: "article" }, p1: { kind: "article", pdf: true } };
const docOf = (doc: HighlightDoc) => (docs[doc.id]?.kind === doc.kind ? docs[doc.id] : undefined);
const code = (f: () => unknown) => {
  try { f(); } catch (err) { return err instanceof DomainError ? err.code : String(err); }
  return "no error";
};

describe("making a highlight", () => {
  it("in a reader: where in which book, and the words", () => {
    expect(createHighlight("h1", {
      quote: "  系統一快速直覺  ", color: "green", doc: { kind: "book", id: "b1" }, locator: { kind: "pdf", page: 12 }, where: " p.12 ",
    }, docOf, 5)).toEqual({
      id: "h1", quote: "系統一快速直覺", color: "green", doc: { kind: "book", id: "b1" }, locator: { kind: "pdf", page: 12 },
      where: "p.12", version: 1, createdAt: 5, updatedAt: 5,
    });
    expect(createHighlight("h2", {
      quote: "q", doc: { kind: "article", id: "a1" }, locator: { kind: "article", start: 3, prefix: "ab", suffix: "cd" },
    }, docOf, 5)).toMatchObject({ color: "yellow", where: "", locator: { kind: "article", start: 3 } });
  });

  it("by hand: a book or article with where, a typed source, or none", () => {
    expect(createHighlight("h1", { quote: "q", doc: { kind: "book", id: "e1" }, where: "第三章" }, docOf, 5))
      .toMatchObject({ doc: { kind: "book", id: "e1" }, where: "第三章" });
    const typed = createHighlight("h2", { quote: "q", source: " 原子習慣\n p.32 " }, docOf, 5);
    expect(typed).toMatchObject({ source: "原子習慣 p.32", where: "" });
    expect(typed.doc).toBeUndefined();
    expect(typed.locator).toBeUndefined();
    const none = createHighlight("h3", { quote: "q", source: "  " }, docOf, 5);
    expect(none.source).toBeUndefined();
  });

  it("keeps at most as much as a quote card shows, and short where and source", () => {
    expect(HIGHLIGHT_QUOTE_MAX).toBe(2000);
    const h = createHighlight("h1", { quote: "字".repeat(3000), source: "源".repeat(300), where: "" }, docOf, 5);
    expect(Array.from(h.quote)).toHaveLength(2000);
    expect(Array.from(h.source!)).toHaveLength(200);
  });

  it("refuses what does not hang together", () => {
    expect(code(() => createHighlight("h1", { quote: "  \n " }, docOf, 5))).toBe("invalid_highlight");
    // a place needs the book or article it is in, of the right kind
    expect(code(() => createHighlight("h1", { quote: "q", locator: { kind: "pdf", page: 1 } }, docOf, 5))).toBe("invalid_highlight");
    expect(code(() => createHighlight("h1", { quote: "q", doc: { kind: "book", id: "b1" }, locator: { kind: "epub", cfi: "epubcfi(/6/2)" } }, docOf, 5)))
      .toBe("locator_mismatch");
    expect(code(() => createHighlight("h1", { quote: "q", doc: { kind: "article", id: "a1" }, locator: { kind: "pdf", page: 1 } }, docOf, 5)))
      .toBe("locator_mismatch");
    // a PDF article's places are its pages, not an article's words
    expect(createHighlight("h1", { quote: "q", doc: { kind: "article", id: "p1" }, locator: { kind: "pdf", page: 2 } }, docOf, 5).locator)
      .toEqual({ kind: "pdf", page: 2 });
    expect(code(() => createHighlight("h1", { quote: "q", doc: { kind: "article", id: "p1" }, locator: { kind: "article", start: 0, prefix: "", suffix: "" } }, docOf, 5)))
      .toBe("locator_mismatch");
    // a typed source is instead of a book or article, never besides one
    expect(code(() => createHighlight("h1", { quote: "q", doc: { kind: "book", id: "b1" }, source: "x" }, docOf, 5))).toBe("invalid_highlight");
    expect(code(() => createHighlight("h1", { quote: "q", doc: { kind: "book", id: "nope" } }, docOf, 5))).toBe("doc_not_found");
    expect(code(() => createHighlight("h1", { quote: "q", doc: { kind: "article", id: "b1" } }, docOf, 5))).toBe("doc_not_found");
  });
});

describe("changing a highlight", () => {
  const read = createHighlight("h1", { quote: "q", doc: { kind: "book", id: "b1" }, locator: { kind: "pdf", page: 2 }, where: "p.2" }, docOf, 5);
  const typed = createHighlight("h2", { quote: "q", source: "原子習慣" }, docOf, 5);

  it("takes a new colour, at the next version", () => {
    expect(editHighlight(read, { base: 1, color: "pink" }, docOf, 9)).toEqual({
      ok: true, highlight: { ...read, color: "pink", version: 2, updatedAt: 9 },
    });
  });

  it("refuses a change based on an older version, answering with the highlight as it is", () => {
    expect(editHighlight(read, { base: 0, color: "pink" }, docOf, 9)).toEqual({ ok: false, conflict: read });
  });

  it("changes nothing, and keeps its version, when nothing is different", () => {
    expect(editHighlight(read, { base: 1, color: "yellow", quote: "q", where: "p.2" }, docOf, 9)).toEqual({ ok: true, highlight: read });
  });

  it("keeps a highlight made in a reader to its words and place", () => {
    expect(code(() => editHighlight(read, { base: 1, quote: "別的字" }, docOf, 9))).toBe("highlight_locked");
    expect(code(() => editHighlight(read, { base: 1, where: "p.3" }, docOf, 9))).toBe("highlight_locked");
    expect(code(() => editHighlight(read, { base: 1, doc: null }, docOf, 9))).toBe("highlight_locked");
  });

  it("lets a typed-in one change anything", () => {
    const toEbook = editHighlight(typed, { base: 1, quote: " 新的字 ", doc: { kind: "book", id: "b1" }, where: "p.9", source: null }, docOf, 9);
    expect(toEbook).toEqual({ ok: true, highlight: { ...typed, quote: "新的字", doc: { kind: "book", id: "b1" }, where: "p.9", source: undefined, version: 2, updatedAt: 9 } });
    if (!toEbook.ok) throw new Error("refused");
    const back = editHighlight(toEbook.highlight, { base: 2, doc: null, where: "", source: "紙本" }, docOf, 10);
    expect(back.ok && back.highlight).toMatchObject({ source: "紙本", where: "", version: 3 });
    expect(back.ok && back.highlight.doc).toBeUndefined();
    expect(code(() => editHighlight(typed, { base: 1, quote: " " }, docOf, 9))).toBe("invalid_highlight");
    expect(code(() => editHighlight(typed, { base: 1, doc: { kind: "book", id: "b1" } }, docOf, 9))).toBe("invalid_highlight");
    expect(code(() => editHighlight(typed, { base: 1, doc: { kind: "book", id: "nope" }, source: null }, docOf, 9))).toBe("doc_not_found");
  });
});
