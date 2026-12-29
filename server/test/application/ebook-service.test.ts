import { describe, it, expect, beforeEach } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { openDb } from "../../src/db/open";
import { createServices, type Services } from "../../src/services";
import { createFileStore } from "../../src/files/file-store";
import { createDiskEbookFiles, createCoverImages } from "../../src/infrastructure/files/ebook-files";
import { EbookError } from "../../src/application/ebook-files";
import { makeEpub, makePdf } from "../../../web/e2e/book-fixtures";

let t: number; let n: number; let db: ReturnType<typeof openDb>; let services: Services; let dir: string;
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const pdf = makePdf({ pages: 3, title: "認知偏誤" });
const png = () => sharp({ create: { width: 40, height: 60, channels: 3, background: "#336699" } }).png().toBuffer();

beforeEach(() => {
  t = 1000; n = 0;
  db = openDb(":memory:");
  dir = mkdtempSync(join(tmpdir(), "think-books-"));
  const files = createFileStore(db, { dir, now: () => t, newId: () => `f${++n}`.padEnd(22, "x") });
  services = createServices(db, {
    now: () => t, newId: () => `b${++n}`,
    books: { files: createDiskEbookFiles(join(dir, "books")), covers: createCoverImages(files) },
  });
});

const read = async (stream: ReadableStream<Uint8Array>) => Buffer.from(await new Response(stream).arrayBuffer());

describe("BookService: upload", () => {
  it("keeps the file on disk and the book in the database", async () => {
    const res = await services.books.upload({ data: pdf, title: " 思考，快與慢 ", author: "康納曼" });
    expect(res).toEqual({
      existing: false,
      book: { id: "b1", title: "思考，快與慢", author: "康納曼", format: "pdf", bytes: pdf.length, sha256: sha(pdf), version: 1, createdAt: 1000, updatedAt: 1000 },
    });
    expect(readFileSync(join(dir, "books", "b1.pdf"))).toEqual(pdf);
    expect(services.books.list()).toEqual([res.book]);
    expect(services.books.get("b1")).toEqual(res.book);
  });

  it("tells the format from the bytes", async () => {
    const epub = makeEpub();
    expect((await services.books.upload({ data: epub, title: "E" })).book.format).toBe("epub");
    expect(existsSync(join(dir, "books", "b1.epub"))).toBe(true);
  });

  it("puts the file back when the same book is uploaded after its file went missing", async () => {
    const { book } = await services.books.upload({ data: pdf, title: "A" });
    rmSync(join(dir, "books", `${book.id}.pdf`));
    expect(await services.books.upload({ data: pdf, title: "B" })).toEqual({ existing: true, book });
    expect(readFileSync(join(dir, "books", `${book.id}.pdf`))).toEqual(pdf);
  });

  it("refuses what is not a PDF or an EPUB, and files over 5MB, writing nothing", async () => {
    await expect(services.books.upload({ data: Buffer.from("<html>"), title: "x" })).rejects.toEqual(new EbookError("unsupported_book"));
    const big = Buffer.concat([pdf, Buffer.alloc(5_000_001 - pdf.length)]);
    await expect(services.books.upload({ data: big, title: "x" })).rejects.toEqual(new EbookError("too_large"));
    expect(services.books.list()).toEqual([]);
    expect(existsSync(join(dir, "books"))).toBe(false);
  });

  it("takes an EPUB of up to 50MB, and refuses one over it", async () => {
    const heavy = makeEpub({ cover: randomBytes(6_000_000), salt: "heavy" });
    expect((await services.books.upload({ data: heavy, title: "圖鑑" })).book).toMatchObject({ format: "epub", bytes: heavy.length });
    const over = Buffer.concat([heavy, Buffer.alloc(50_000_001 - heavy.length)]);
    await expect(services.books.upload({ data: over, title: "x" })).rejects.toEqual(new EbookError("too_large"));
  });

  it("returns the book already made from the same file instead of a second one", async () => {
    const first = await services.books.upload({ data: pdf, title: "A" });
    expect(await services.books.upload({ data: pdf, title: "B" })).toEqual({ existing: true, book: first.book });
    expect(services.books.list()).toHaveLength(1);
  });

  it("takes the same file again once its book was deleted", async () => {
    const first = await services.books.upload({ data: pdf, title: "A" });
    expect(services.books.delete(first.book.id)).toBe(true);
    const again = await services.books.upload({ data: pdf, title: "A" });
    expect(again.existing).toBe(false);
    expect(again.book.id).not.toBe(first.book.id);
  });

  it("keeps a cover drawn by the browser, and the book even when the cover is not an image", async () => {
    const withCover = await services.books.upload({ data: pdf, title: "A", cover: await png() });
    expect(withCover.book.coverFileId).toMatch(/^f\d/);
    const without = await services.books.upload({ data: makePdf({ pages: 1, salt: "x" }), title: "B", cover: Buffer.from("not an image") });
    expect(without.book).not.toHaveProperty("coverFileId");
  });
});

describe("BookService: reading", () => {
  it("serves the whole file, or a range of it", async () => {
    const { book } = await services.books.upload({ data: pdf, title: "A" });
    expect(await services.books.fileSize(book)).toBe(pdf.length);
    expect(await read(services.books.readFile(book))).toEqual(pdf);
    expect(await read(services.books.readFile(book, { start: 5, end: 9 }))).toEqual(pdf.subarray(5, 10));
  });

  it("says when the file is not on disk", async () => {
    const { book } = await services.books.upload({ data: pdf, title: "A" });
    expect(await services.books.fileSize({ ...book, id: "gone" })).toBeUndefined();
  });

  it("records progress without an edit, and lists the books read or added last first", async () => {
    const a = (await services.books.upload({ data: pdf, title: "A" })).book;
    t = 2000;
    const b = (await services.books.upload({ data: makePdf({ pages: 1, salt: "b" }), title: "B" })).book;
    t = 3000;
    const c = (await services.books.upload({ data: makePdf({ pages: 1, salt: "c" }), title: "C" })).book;
    expect(services.books.list().map((x) => x.title)).toEqual(["C", "B", "A"]);
    t = 4000;
    expect(services.books.recordProgress(a.id, { locator: { kind: "pdf", page: 2 }, fraction: 0.5 })).toBe(true);
    expect(services.books.list().map((x) => x.title)).toEqual(["A", "C", "B"]);
    // a book added after the last reading comes first: it is what was done last
    t = 5000;
    const d = (await services.books.upload({ data: makePdf({ pages: 1, salt: "d" }), title: "D" })).book;
    expect(services.books.list().map((x) => x.title)).toEqual(["D", "A", "C", "B"]);
    void d;
    expect(services.books.get(a.id)).toEqual({ ...a, progress: { locator: { kind: "pdf", page: 2 }, fraction: 0.5 }, readAt: 4000 });
    expect(services.books.recordProgress("nope", { locator: { kind: "pdf", page: 2 }, fraction: 0.5 })).toBe(false);
    expect(() => services.books.recordProgress(c.id, { locator: { kind: "epub", cfi: "epubcfi(/6/2)" }, fraction: 0 }))
      .toThrow(expect.objectContaining({ code: "locator_mismatch" }));
    void b;
  });

  it("renames from the version it holds", async () => {
    const { book } = await services.books.upload({ data: pdf, title: "A" });
    t = 2000;
    expect(services.books.rename(book.id, "新", 1)).toEqual({ ok: true, book: { ...book, title: "新", version: 2, updatedAt: 2000 } });
    expect(services.books.rename(book.id, "又", 1)).toEqual({ ok: false, conflict: { version: 2 } });
    expect(services.books.rename("nope", "x", 1)).toBeUndefined();
  });

  it("gets a cover later, refusing what is not an image", async () => {
    const { book } = await services.books.upload({ data: pdf, title: "A" });
    const covered = await services.books.setCover(book.id, await png());
    expect(covered?.coverFileId).toMatch(/^f\d/);
    await expect(services.books.setCover(book.id, Buffer.from("x"))).rejects.toEqual(new EbookError("unsupported_image"));
    expect(await services.books.setCover("nope", await png())).toBeUndefined();
  });

  it("deletes a book once, out of the list", async () => {
    const { book } = await services.books.upload({ data: pdf, title: "A" });
    expect(services.books.delete(book.id)).toBe(true);
    expect(services.books.delete(book.id)).toBe(false);
    expect(services.books.get(book.id)).toBeUndefined();
    expect(services.books.list()).toEqual([]);
  });
});
