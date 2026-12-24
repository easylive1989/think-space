import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { makeApp, login, json } from "./helpers";
import { makeEpub, makePdf } from "../../web/e2e/book-fixtures";

type App = ReturnType<typeof makeApp>["app"];
const send = (app: App, method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(path, body === undefined ? { method, headers: cookie ? { cookie } : {} } : { method, ...json(body, cookie) });

const pdf = makePdf({ pages: 3, title: "認知偏誤" });
const png = () => sharp({ create: { width: 40, height: 60, channels: 3, background: "#336699" } }).png().toBuffer();

/** an upload as the shelf makes it: for a book's info (a new one unless given; null leaves it out) */
async function upload(app: App, cookie: string | undefined, fields: { file?: Uint8Array; title?: string; author?: string; cover?: Uint8Array; listedBookId?: string | null }) {
  const form = new FormData();
  let listedBookId = fields.listedBookId;
  if (listedBookId === undefined) {
    listedBookId = cookie ? (await (await send(app, "POST", "/api/listed-books", { title: "書" }, cookie)).json()).id : "someone";
  }
  if (listedBookId !== null) form.set("listedBookId", listedBookId!);
  if (fields.file) form.set("file", new Blob([new Uint8Array(fields.file)]), "book.pdf");
  if (fields.title !== undefined) form.set("title", fields.title);
  if (fields.author !== undefined) form.set("author", fields.author);
  if (fields.cover) form.set("cover", new Blob([new Uint8Array(fields.cover)], { type: "image/png" }), "cover.png");
  return app.request("/api/books", { method: "POST", body: form, headers: cookie ? { cookie } : {} });
}

async function withBook() {
  const made = makeApp();
  const cookie = await login(made.app);
  const res = await upload(made.app, cookie, { file: pdf, title: "認知偏誤", author: "康納曼" });
  const { book } = await res.json();
  return { ...made, cookie, book };
}

describe("books API", () => {
  it("answers visitors with the same 401 everywhere, whatever exists", async () => {
    const { app, book, services } = await withBook();
    const bodies = new Set<string>();
    const calls: [string, string, unknown?][] = [
      ["GET", "/api/books"], ["GET", `/api/books/${book.id}`], ["GET", "/api/books/nope"],
      ["PATCH", `/api/books/${book.id}`, { base: 1, title: "x" }], ["DELETE", `/api/books/${book.id}`], ["DELETE", "/api/books/nope"],
      ["GET", `/api/books/${book.id}/file`], ["GET", "/api/books/nope/file"],
      ["PUT", `/api/books/${book.id}/progress`, { locator: { kind: "pdf", page: 1 }, fraction: 0 }],
      ["PUT", `/api/books/${book.id}/cover`, {}],
      ["GET", `/api/books/${book.id}/relations`], ["GET", "/api/books/nope/relations"],
    ];
    for (const [method, path, body] of calls) {
      const res = await send(app, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(401);
      bodies.add(await res.text());
    }
    const up = await upload(app, undefined, { file: pdf, title: "x" });
    expect(up.status).toBe(401);
    bodies.add(await up.text());
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    expect(services.books.list()).toHaveLength(1);
  });

  it("takes an upload, and gives back the book already made from the same file", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const res = await upload(app, cookie, { file: pdf, title: " 認知偏誤 ", author: "康納曼", cover: await png() });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ existing: false, book: { title: "認知偏誤", author: "康納曼", format: "pdf", bytes: pdf.length, version: 1 } });
    expect(body.book.coverFileId).toBeTruthy();
    expect(body.listed).toMatchObject({ bookId: body.book.id });
    const again = await upload(app, cookie, { file: pdf, title: "別的名字", listedBookId: body.listed.id });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ existing: true, book: body.book, listed: { id: body.listed.id, bookId: body.book.id } });
    expect(await (await send(app, "GET", "/api/books", undefined, cookie)).json()).toEqual([body.book]);
    // the cover is the owner's alone, like the book
    const cover = await app.request(`/api/files/${body.book.coverFileId}/thumb`);
    expect(cover.status).toBe(404);
    expect((await app.request(`/api/files/${body.book.coverFileId}/thumb`, { headers: { cookie } })).status).toBe(200);
  });

  it("takes an EPUB too", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const res = await upload(app, cookie, { file: makeEpub(), title: "電子書" });
    expect(res.status).toBe(201);
    expect((await res.json()).book.format).toBe("epub");
  });

  it("refuses uploads that are not books, too big, or not a form", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    const notBook = await upload(app, cookie, { file: Buffer.from("<html></html>"), title: "x" });
    expect(notBook.status).toBe(415);
    expect(await notBook.json()).toEqual({ error: "unsupported_book" });
    const big = await upload(app, cookie, { file: Buffer.concat([pdf, Buffer.alloc(5_000_001 - pdf.length)]), title: "x" });
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ error: "payload_too_large" });
    const huge = await upload(app, cookie, { file: Buffer.concat([pdf, Buffer.alloc(8_000_000)]), title: "x" });
    expect(huge.status).toBe(413);
    const pastAll = await upload(app, cookie, { file: Buffer.concat([makeEpub(), Buffer.alloc(60_000_000)]), title: "x" });
    expect(pastAll.status).toBe(413);
    expect((await upload(app, cookie, { title: "no file" })).status).toBe(400);
    expect((await upload(app, cookie, { file: pdf, title: "x".repeat(2001) })).status).toBe(400);
    expect((await send(app, "POST", "/api/books", { file: "x" }, cookie)).status).toBe(400);
    expect(services.books.list()).toEqual([]);
  });

  it("takes an e-book only for a book's info, and links it there", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    // no book info, or one that is not there: nothing is kept
    const bare = await upload(app, cookie, { file: pdf, title: "x", listedBookId: null });
    expect(bare.status).toBe(400);
    expect(await bare.json()).toEqual({ error: "invalid_body" });
    const nowhere = await upload(app, cookie, { file: pdf, title: "x", listedBookId: "nope" });
    expect(nowhere.status).toBe(400);
    expect(await nowhere.json()).toEqual({ error: "no_such_listed_book" });
    expect(services.books.list()).toEqual([]);

    const first = await (await send(app, "POST", "/api/listed-books", { title: "認知偏誤" }, cookie)).json();
    const made = await upload(app, cookie, { file: pdf, title: "認知偏誤", listedBookId: first.id });
    expect(made.status).toBe(201);
    const { book } = await made.json();
    expect(services.listedBooks.get(first.id)?.bookId).toBe(book.id);

    // the same file for another book: it is that first one's, so nothing changes
    const second = await (await send(app, "POST", "/api/listed-books", { title: "另一本" }, cookie)).json();
    const taken = await upload(app, cookie, { file: pdf, title: "x", listedBookId: second.id });
    expect(taken.status).toBe(409);
    expect(await taken.json()).toEqual({ error: "book_linked", listedBook: { id: first.id, title: "認知偏誤" } });
    expect(services.listedBooks.get(second.id)?.bookId).toBeUndefined();

    // a book with a file takes no other
    const other = await upload(app, cookie, { file: makeEpub(), title: "x", listedBookId: first.id });
    expect(other.status).toBe(409);
    expect(await other.json()).toEqual({ error: "has_book" });
    expect(services.books.list()).toHaveLength(1);
  });

  it("renames with a version check", async () => {
    const { app, cookie, book } = await withBook();
    const res = await send(app, "PATCH", `/api/books/${book.id}`, { base: 1, title: "新名字" }, cookie);
    expect(await res.json()).toMatchObject({ title: "新名字", version: 2 });
    const stale = await send(app, "PATCH", `/api/books/${book.id}`, { base: 1, title: "舊" }, cookie);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "conflict", version: 2 });
    expect((await send(app, "PATCH", "/api/books/nope", { base: 1, title: "x" }, cookie)).status).toBe(404);
    for (const body of [{ title: "x" }, { base: 1, title: "  " }, { base: 1 }, { base: -1, title: "x" }]) {
      expect((await send(app, "PATCH", `/api/books/${book.id}`, body, cookie)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("sets and clears a book's category (類型) with a version check", async () => {
    const { app, cookie, book } = await withBook();
    const set = await send(app, "PATCH", `/api/books/${book.id}`, { base: 1, category: "心理學" }, cookie);
    expect(await set.json()).toMatchObject({ title: "認知偏誤", category: "心理學", version: 2 });
    expect(await (await send(app, "GET", `/api/books/${book.id}`, undefined, cookie)).json()).toMatchObject({ category: "心理學" });
    const cleared = await send(app, "PATCH", `/api/books/${book.id}`, { base: 2, category: null }, cookie);
    expect(await cleared.json()).not.toHaveProperty("category");
    expect((await send(app, "PATCH", `/api/books/${book.id}`, { base: 2, category: "x" }, cookie)).status).toBe(409);
    expect((await send(app, "PATCH", `/api/books/${book.id}`, { base: 3, category: 5 }, cookie)).status).toBe(400);
  });

  it("records progress, refusing places that are not of the book", async () => {
    const { app, cookie, book, clock } = await withBook();
    clock.t = 5000;
    const ok = await send(app, "PUT", `/api/books/${book.id}/progress`, { locator: { kind: "pdf", page: 2, offset: 0.5 }, fraction: 0.5 }, cookie);
    expect(ok.status).toBe(204);
    expect(await (await send(app, "GET", `/api/books/${book.id}`, undefined, cookie)).json())
      .toMatchObject({ progress: { locator: { kind: "pdf", page: 2, offset: 0.5 }, fraction: 0.5 }, readAt: 5000, version: 1 });
    for (const body of [
      { locator: { kind: "epub", cfi: "epubcfi(/6/2)" }, fraction: 0.5 }, { locator: { kind: "pdf", page: 0 }, fraction: 0.5 },
      { locator: { kind: "pdf", page: 1 }, fraction: 2 }, { fraction: 0.5 },
    ]) expect((await send(app, "PUT", `/api/books/${book.id}/progress`, body, cookie)).status, JSON.stringify(body)).toBe(400);
    expect((await send(app, "PUT", "/api/books/nope/progress", { locator: { kind: "pdf", page: 1 }, fraction: 0 }, cookie)).status).toBe(404);
  });

  it("takes a cover later", async () => {
    const { app, cookie, book } = await withBook();
    const res = await app.request(`/api/books/${book.id}/cover`, {
      method: "PUT", body: await png(), headers: { cookie, "content-type": "image/png" },
    });
    expect(res.status).toBe(200);
    expect((await res.json()).coverFileId).toBeTruthy();
    const bad = await app.request(`/api/books/${book.id}/cover`, { method: "PUT", body: "x", headers: { cookie, "content-type": "image/png" } });
    expect(bad.status).toBe(415);
    const notImage = await app.request(`/api/books/${book.id}/cover`, { method: "PUT", body: "x", headers: { cookie, "content-type": "text/plain" } });
    expect(notImage.status).toBe(415);
    expect((await app.request("/api/books/nope/cover", { method: "PUT", body: await png(), headers: { cookie, "content-type": "image/png" } })).status).toBe(404);
  });

  it("deletes a book", async () => {
    const { app, cookie, book } = await withBook();
    expect((await send(app, "DELETE", `/api/books/${book.id}`, undefined, cookie)).status).toBe(204);
    expect((await send(app, "DELETE", `/api/books/${book.id}`, undefined, cookie)).status).toBe(404);
    expect((await send(app, "GET", `/api/books/${book.id}`, undefined, cookie)).status).toBe(404);
    expect((await send(app, "GET", `/api/books/${book.id}/file`, undefined, cookie)).status).toBe(404);
  });
});

describe("a book's file", () => {
  const etag = `"${createHash("sha256").update(pdf).digest("hex")}"`;

  it("is served whole, cached for good, never shown by the browser on the site's origin", async () => {
    const { app, cookie, book } = await withBook();
    const res = await app.request(`/api/books/${book.id}/file`, { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(pdf);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("content-disposition")).toBe("attachment");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("content-length")).toBe(String(pdf.length));
    expect(res.headers.get("etag")).toBe(etag);
    const again = await app.request(`/api/books/${book.id}/file`, { headers: { cookie, "if-none-match": etag } });
    expect(again.status).toBe(304);
  });

  it("is served in ranges", async () => {
    const { app, cookie, book } = await withBook();
    const get = (range: string, extra: Record<string, string> = {}) =>
      app.request(`/api/books/${book.id}/file`, { headers: { cookie, range, ...extra } });
    let res = await get("bytes=10-19");
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 10-19/${pdf.length}`);
    expect(res.headers.get("content-length")).toBe("10");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(pdf.subarray(10, 20));
    res = await get(`bytes=${pdf.length - 5}-`);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(pdf.subarray(pdf.length - 5));
    res = await get("bytes=-7");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(pdf.subarray(pdf.length - 7));
    res = await get(`bytes=0-${pdf.length + 100}`);
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 0-${pdf.length - 1}/${pdf.length}`);
    res = await get(`bytes=${pdf.length}-`);
    expect(res.status).toBe(416);
    expect(res.headers.get("content-range")).toBe(`bytes */${pdf.length}`);
    // what this server does not split up, it sends whole
    for (const range of ["bytes=0-1,5-6", "items=0-1", "bytes=5-2", "bytes=x-y"]) {
      res = await get(range);
      expect(res.status, range).toBe(200);
      expect((await res.arrayBuffer()).byteLength).toBe(pdf.length);
    }
    // a range of a different version of the file is not a range of this one
    res = await get("bytes=0-1", { "if-range": '"other"' });
    expect(res.status).toBe(200);
    res = await get("bytes=0-1", { "if-range": etag });
    expect(res.status).toBe(206);
  });

  it("lists what mentions a book or a highlight of it", async () => {
    const { app, cookie, book, services } = await withBook();
    const { highlight: passage } = services.highlights.create({
      quote: "q", doc: { kind: "book", id: book.id }, locator: { kind: "pdf", page: 2 }, where: "p.2",
    });
    const space = services.spaces.create("讀書");
    services.canvas.save(space.id, {
      upserts: [{ id: "q1", kind: "sticky", text: `q\n\n— [[${passage.id}|x]]`, data: { type: "embeddable" } }], deletes: [],
    });
    const res = await app.request(`/api/books/${book.id}/relations`, { headers: { cookie } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.book).toMatchObject({ id: book.id, bookId: book.id, kind: "book" });
    expect(body.mentionedBy.map((s: { id: string }) => s.id)).toEqual(["q1"]);
    expect((await app.request(`/api/books/${passage.id}/relations`, { headers: { cookie } })).status).toBe(404);
  });
});
