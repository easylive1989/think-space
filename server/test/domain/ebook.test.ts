import { describe, it, expect } from "vitest";
import {
  BOOK_MAX_BYTES, ebookMaxBytes, ebookFormatOf, bookTitle, isEbookLocator, isFraction, locatorFitsEbook, newEbook, recordProgress, renameEbook,
  setEbookCover, editEbook,
} from "../../src/domain/ebook";
import { makeEpub, makePdf, makeZip } from "../../../web/e2e/book-fixtures";

const ascii = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));

describe("book formats", () => {
  it("are told by the file's first bytes, never by its name", () => {
    expect(ebookFormatOf(makePdf({ pages: 1 }))).toBe("pdf");
    expect(ebookFormatOf(makeEpub())).toBe("epub");
  });

  it("accept a PDF header a little way into the file, as readers do", () => {
    expect(ebookFormatOf(ascii("\n\n  %PDF-1.4\n..."))).toBe("pdf");
    expect(ebookFormatOf(ascii(`${" ".repeat(2000)}%PDF-1.4`))).toBeUndefined();
  });

  it("take a zip for an EPUB only when it says so", () => {
    // mimetype first and stored, as the EPUB container format asks
    expect(ebookFormatOf(makeZip([{ name: "mimetype", data: "application/epub+zip", store: true }]))).toBe("epub");
    // some tools get the order wrong; the container file still makes it an EPUB
    expect(ebookFormatOf(makeZip([
      { name: "META-INF/container.xml", data: "<container/>" },
      { name: "mimetype", data: "application/epub+zip" },
    ]))).toBe("epub");
    expect(ebookFormatOf(makeZip([{ name: "mimetype", data: "application/vnd.oasis.opendocument.text", store: true }]))).toBeUndefined();
    expect(ebookFormatOf(makeZip([{ name: "photo.jpg", data: "not a book" }]))).toBeUndefined();
  });

  it("refuse anything else", () => {
    expect(ebookFormatOf(new Uint8Array())).toBeUndefined();
    expect(ebookFormatOf(ascii("PK"))).toBeUndefined();
    expect(ebookFormatOf(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBeUndefined();
  });

  it("are at most 5MB as a PDF, 50MB as an EPUB", () => {
    expect(BOOK_MAX_BYTES).toBe(5_000_000);
    expect(BOOK_MAX_BYTES).toBeLessThan(5 * 1024 * 1024);
    expect(ebookMaxBytes("pdf")).toBe(5_000_000);
    expect(ebookMaxBytes("epub")).toBe(50_000_000);
  });
});

describe("books", () => {
  const book = newEbook("b1", { title: " 思考，快與慢 ", author: " 康納曼 ", format: "pdf", bytes: 1234, sha256: "abc" }, 5);

  it("are created at version 1, without progress", () => {
    expect(book).toEqual({
      id: "b1", title: "思考，快與慢", author: "康納曼", format: "pdf", bytes: 1234, sha256: "abc", version: 1, createdAt: 5, updatedAt: 5,
    });
    expect(newEbook("b2", { title: "T", author: "  ", format: "epub", bytes: 1, sha256: "x", coverFileId: "c" }, 5))
      .toEqual({ id: "b2", title: "T", format: "epub", bytes: 1, sha256: "x", coverFileId: "c", version: 1, createdAt: 5, updatedAt: 5 });
  });

  it("get a title even when the file has none", () => {
    expect(bookTitle("  ")).toBe("未命名");
    expect(bookTitle(undefined)).toBe("未命名");
    expect(bookTitle("a\nb\tc")).toBe("a b c");
    expect(Array.from(bookTitle("長".repeat(300))).length).toBe(200);
  });

  it("are renamed only from the version the server holds", () => {
    expect(renameEbook(book, "新書名", 1, 9)).toEqual({ ok: true, book: { ...book, title: "新書名", version: 2, updatedAt: 9 } });
    expect(renameEbook({ ...book, version: 3 }, "新書名", 2, 9)).toEqual({ ok: false, conflict: { version: 3 } });
    // a blank name keeps the one it has
    expect(renameEbook(book, "  ", 1, 9)).toMatchObject({ ok: true, book: { title: "思考，快與慢" } });
  });

  it("get a category (類型) as an edit, from the version the server holds", () => {
    expect(editEbook(book, { category: "  投資  理財 " }, 1, 9)).toEqual({ ok: true, book: { ...book, category: "投資 理財", version: 2, updatedAt: 9 } });
    const sorted = { ...book, category: "投資" };
    expect(editEbook(sorted, { category: null }, 1, 9)).toEqual({ ok: true, book: { ...book, version: 2, updatedAt: 9 } });
    expect(editEbook(sorted, { category: "   " }, 1, 9)).toEqual({ ok: true, book: { ...book, version: 2, updatedAt: 9 } });
    expect(editEbook(book, { title: "新書名", category: "心理" }, 1, 9)).toMatchObject({ ok: true, book: { title: "新書名", category: "心理" } });
    expect(editEbook(book, { category: "x".repeat(300) }, 1, 9)).toMatchObject({ ok: true, book: { category: "x".repeat(200) } });
    expect(editEbook({ ...book, version: 3 }, { category: "心理" }, 2, 9)).toEqual({ ok: false, conflict: { version: 3 } });
  });

  it("record how far they were read without counting as an edit", () => {
    const read = recordProgress(book, { locator: { kind: "pdf", page: 12, offset: 0.5 }, fraction: 0.4 }, 20);
    expect(read).toEqual({ ...book, progress: { locator: { kind: "pdf", page: 12, offset: 0.5 }, fraction: 0.4 }, readAt: 20 });
    expect(read.version).toBe(1);
    expect(read.updatedAt).toBe(5);
  });

  it("get a cover without counting as an edit of their name", () => {
    expect(setEbookCover(book, "file1", 30)).toEqual({ ...book, coverFileId: "file1", updatedAt: 30 });
    expect(setEbookCover({ ...book, coverFileId: "file1" }, undefined, 30)).toEqual({ ...book, updatedAt: 30 });
  });
});

describe("places in a book", () => {
  it("are a PDF page with how far down it, or an EPUB CFI", () => {
    expect(isEbookLocator({ kind: "pdf", page: 1 })).toBe(true);
    expect(isEbookLocator({ kind: "pdf", page: 300, offset: 0.25 })).toBe(true);
    expect(isEbookLocator({ kind: "epub", cfi: "epubcfi(/6/4!/4,/2,/6)" })).toBe(true);
  });

  it("refuse anything else", () => {
    for (const bad of [
      null, "x", {}, { kind: "pdf" }, { kind: "pdf", page: 0 }, { kind: "pdf", page: 1.5 }, { kind: "pdf", page: 1, offset: 2 },
      { kind: "pdf", page: 1, offset: Number.NaN }, { kind: "pdf", page: 1_000_001 }, { kind: "epub", cfi: "chapter-1" },
      { kind: "epub", cfi: `epubcfi(${"/2".repeat(1000)})` }, { kind: "mobi", page: 1 }, { kind: "pdf", page: 1, extra: 1 },
    ]) expect(isEbookLocator(bad), JSON.stringify(bad)).toBe(false);
  });

  it("belong to a book of their kind", () => {
    expect(locatorFitsEbook({ format: "pdf" }, { kind: "pdf", page: 1 })).toBe(true);
    expect(locatorFitsEbook({ format: "epub" }, { kind: "pdf", page: 1 })).toBe(false);
    expect(locatorFitsEbook({ format: "epub" }, { kind: "epub", cfi: "epubcfi(/6/2)" })).toBe(true);
  });

  it("are read as a fraction of the whole book", () => {
    expect(isFraction(0)).toBe(true);
    expect(isFraction(1)).toBe(true);
    expect(isFraction(0.3)).toBe(true);
    expect(isFraction(-0.1)).toBe(false);
    expect(isFraction(1.01)).toBe(false);
    expect(isFraction(Number.NaN)).toBe(false);
    expect(isFraction("0.5")).toBe(false);
  });
});
