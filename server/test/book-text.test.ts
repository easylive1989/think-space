import { describe, expect, it } from "vitest";
import { epubCfi, epubText } from "../src/infrastructure/books/epub-text";
import { pdfText } from "../src/infrastructure/books/pdf-text";
import { findAll, findQuote, readParts } from "../src/domain/book-text";
import { makeEpub, makePdf, makeZip } from "../../web/e2e/book-fixtures";

describe("reading a book's words", () => {
  it("reads a PDF page by page, with its outline", async () => {
    const book = await pdfText(makePdf({ pages: 3, outline: [{ title: "開頭", page: 1 }, { title: "中間", page: 2 }] }));
    expect(book.format).toBe("pdf");
    expect(book.sections).toHaveLength(3);
    expect(book.sections[1]!.text).toContain("標記2");
    expect(book.toc).toEqual([{ title: "開頭", at: 1 }, { title: "中間", at: 2 }]);
  });

  it("reads an EPUB chapter by chapter, named by its table of contents, without what a script would show", () => {
    const book = epubText(makeEpub({ withScript: true }));
    expect(book.format).toBe("epub");
    expect(book.sections.map((s) => s.title)).toEqual(["第 1 章", "第 2 章", "第 3 章", undefined]);
    expect(book.sections[1]!.text.split("\n")[1]).toBe("系統一快速直覺，系統二緩慢理性，這是第 2 章第 1 段。段落標記2-1。");
    expect(book.sections[3]!.text).not.toContain("top.__epubScript");
    expect(book.toc).toEqual([{ title: "第 1 章", at: 1 }, { title: "第 2 章", at: 2 }, { title: "第 3 章", at: 3 }]);
  });

  it("makes the CFI the reader makes of a selection", () => {
    const data = makeEpub();
    const book = epubText(data);
    const found = findQuote(book.sections.map((s) => s.text), "段落標記2-3")!;
    expect(found.part).toBe(1);
    const cfi = epubCfi(data, found.part, found.partStart, found.partEnd);
    // the 2nd spine item; body (4), 3rd paragraph (8: h1 is 2), its text (1)
    expect(cfi).toMatch(/^epubcfi\(\/6\/4!\/4\/8,\/1:\d+,\/1:\d+\)$/);
  });

  it("reads one whose names hold a bare %, and whose elements go thousands deep", () => {
    const page = (body: string) => `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>${body}</body></html>`;
    const book = epubText(makeZip([
      { name: "META-INF/container.xml", data: `<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>` },
      { name: "book.opf", data: `<package><manifest><item id="a" href="100%.xhtml" media-type="application/xhtml+xml"/>`
        + `<item id="b" href="deep.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>` },
      { name: "100%.xhtml", data: page("<p>百分之百</p>") },
      { name: "deep.xhtml", data: page(`<p>開頭</p>${"<div>".repeat(3000)}深處${"</div>".repeat(3000)}<p>結尾</p>`) },
    ]));
    expect(book.sections.map((s) => s.text)).toEqual(["百分之百", "開頭\n結尾"]);
  });

  it("refuses a small file that holds more elements than there is memory for", () => {
    const heavy = makeZip([
      { name: "META-INF/container.xml", data: `<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>` },
      { name: "book.opf", data: `<package><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>` },
      { name: "a.xhtml", data: `<html><body>字${"<i/>".repeat(1_000_000)}</body></html>` },
    ]);
    expect(heavy.length).toBeLessThan(30_000);
    expect(() => epubText(heavy)).toThrow(/book_unreadable/);
  });

  it("refuses what is no book", () => {
    expect(() => epubText(new Uint8Array([1, 2, 3]))).toThrow(/book_unreadable/);
    expect(() => epubText(makeZip([{ name: "x", data: "y" }]))).toThrow(/book_unreadable/);
  });
});

describe("finding words in a book", () => {
  const parts = ["第一頁\n認知 偏誤\n會讓我們", "高估自己。\n第二頁", "認知偏誤又來了"];
  it("finds a quote whatever its spaces, the first, or the one in the part asked for", () => {
    expect(findQuote(parts, "認知偏誤")).toMatchObject({ part: 0, partStart: 3, raw: "認知 偏誤" });
    expect(findQuote(parts, "認知偏誤", 2)).toMatchObject({ part: 2, partStart: 0 });
    expect(findQuote(parts, "沒有")).toBeNull();
  });
  it("finds a quote that runs on into the next part", () => {
    expect(findQuote(parts, "會讓我們高估自己")).toMatchObject({ part: 0, endPart: 1, raw: "會讓我們\n高估自己" });
  });
  it("lists places with a little around them", () => {
    expect(findAll(parts, "認知偏誤", 10).map((f) => f.part)).toEqual([0, 2]);
  });
  it("reads parts up to a size, cutting one that does not fit", () => {
    const book = { format: "pdf" as const, sections: [{ text: "aaaa" }, { text: "bbbbbb" }, { text: "c" }], toc: [] };
    expect(readParts(book, 1, 0, 7)).toEqual({ parts: [{ n: 1, text: "aaaa" }, { n: 2, text: "bbb" }], next: { from: 2, at: 3 } });
    expect(readParts(book, 2, 3, 10)).toEqual({ parts: [{ n: 2, text: "bbb", from: 3 }, { n: 3, text: "c" }], next: null });
  });
});
