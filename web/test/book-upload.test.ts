import { describe, it, expect, vi } from "vitest";
import { authorFrom, ebookFormatGuess, readEbookFacts, titleFrom, uploadRefusal } from "../src/books/upload";

const readers = vi.hoisted(() => ({ pdf: vi.fn(), epub: vi.fn() }));
vi.mock("../src/books/pdf-facts", () => ({ readPdfFacts: readers.pdf }));
vi.mock("../src/books/epub-facts", () => ({ readEpubFacts: readers.epub }));
import { readLabel } from "../src/books/shelf";

const file = (name: string, size: number, type = "") => ({ name, size, type });

describe("uploadRefusal", () => {
  it("takes a PDF of up to 5MB", () => {
    expect(uploadRefusal(file("書.pdf", 5_000_000, "application/pdf"))).toBeUndefined();
    expect(ebookFormatGuess(file("書.PDF", 1))).toBe("pdf");
    expect(ebookFormatGuess(file("book", 1, "application/pdf"))).toBe("pdf");
  });

  it("takes an EPUB of up to 50MB", () => {
    expect(uploadRefusal(file("書.epub", 5_000_001, "application/epub+zip"))).toBeUndefined();
    expect(uploadRefusal(file("書.epub", 50_000_000, "application/epub+zip"))).toBeUndefined();
    expect(ebookFormatGuess(file("書.EPUB", 1))).toBe("epub");
    expect(ebookFormatGuess(file("book", 1, "application/epub+zip"))).toBe("epub");
  });

  it("says why a file larger than 5MB is not uploaded, before reading it", () => {
    expect(uploadRefusal(file("大書.pdf", 5_000_001, "application/pdf")))
      .toBe("「大書.pdf」有 5.0 MB，超過 5 MB 的上限");
    expect(uploadRefusal(file("掃描.pdf", 23_456_789))).toContain("有 23.5 MB");
    expect(uploadRefusal(file("圖鑑.epub", 50_000_001))).toBe("「圖鑑.epub」有 50.0 MB，超過 EPUB 50 MB 的上限");
  });

  it("refuses what is not a book, and an empty file", () => {
    expect(uploadRefusal(file("圖.png", 10, "image/png"))).toBe("「圖.png」不是 PDF 或 EPUB");
    expect(uploadRefusal(file("空.pdf", 0))).toBe("「空.pdf」是空的");
  });
});

describe("titleFrom", () => {
  it("takes the title the book gives, else its file's name", () => {
    expect(titleFrom("  快思慢想  ", "kahneman.pdf")).toBe("快思慢想");
    expect(titleFrom(undefined, "快思慢想.pdf")).toBe("快思慢想");
    expect(titleFrom("", "a.b.epub")).toBe("a.b");
    // what writing software leaves behind is not a title
    expect(titleFrom("untitled", "原子習慣.pdf")).toBe("原子習慣");
    expect(titleFrom("Microsoft Word - 報告.docx", "x.pdf")).toBe("報告");
  });

  it("keeps as much of a long title as the book does (200 characters)", () => {
    expect(titleFrom("書".repeat(5000), "x.pdf")).toBe("書".repeat(200));
    expect(Array.from(titleFrom("😀".repeat(300), "x.pdf"))).toHaveLength(200);
    expect(titleFrom(undefined, `${"名".repeat(250)}.pdf`)).toBe("名".repeat(200));
  });
});

describe("authorFrom", () => {
  it("takes the authors the book gives, on one line, as much as the book keeps", () => {
    expect(authorFrom("  塞勒\n  桑思坦 ")).toBe("塞勒 桑思坦");
    expect(authorFrom("作".repeat(3000))).toBe("作".repeat(200));
    expect(authorFrom("   ")).toBeUndefined();
    expect(authorFrom(undefined)).toBeUndefined();
  });
});

describe("readLabel", () => {
  const at = (fraction?: number) => (fraction === undefined ? {} : { progress: { locator: { kind: "pdf" as const, page: 1 }, fraction } });
  it("says how far the book was read", () => {
    expect(readLabel(at())).toBe("還沒讀");
    expect(readLabel(at(0))).toBe("剛開始讀");
    expect(readLabel(at(0.004))).toBe("剛開始讀");
    expect(readLabel(at(0.326))).toBe("讀到 33%");
    expect(readLabel(at(0.996))).toBe("讀完了");
  });
});

describe("readBookFacts", () => {
  it("reads a book with its own format's reader", async () => {
    readers.pdf.mockResolvedValueOnce({ title: "PDF" });
    readers.epub.mockResolvedValueOnce({ title: "EPUB" });
    const blob = new Blob(["x"]);
    expect(await readEbookFacts(blob, "pdf")).toEqual({ title: "PDF" });
    expect(await readEbookFacts(blob, "epub")).toEqual({ title: "EPUB" });
    expect(readers.pdf).toHaveBeenCalledWith(blob);
    expect(readers.epub).toHaveBeenCalledWith(blob);
  });
});
