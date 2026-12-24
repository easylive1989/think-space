import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { makeApp, login, json } from "./helpers";
import { makePdf } from "../../web/e2e/book-fixtures";

type App = ReturnType<typeof makeApp>["app"];
const send = (app: App, method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(path, body === undefined ? { method, headers: cookie ? { cookie } : {} } : { method, ...json(body, cookie) });

describe("listed books API (books without a file)", () => {
  it("refuses a body too large to be a book's fields, before reading it", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    const book = await (await send(app, "POST", "/api/listed-books", { title: "原子習慣" }, cookie)).json();
    const big = "x".repeat(70 * 1024);
    const calls: [string, string, unknown][] = [
      ["POST", "/api/listed-books", { title: "x", pad: big }],
      ["PATCH", `/api/listed-books/${book.id}`, { base: 1, title: "x", pad: big }],
      ["PUT", `/api/listed-books/${book.id}/book`, { bookId: "x", pad: big }],
    ];
    for (const [method, path, body] of calls) {
      const res = await send(app, method, path, body, cookie);
      expect(res.status, `${method} ${path}`).toBe(413);
      expect(await res.json()).toEqual({ error: "payload_too_large" });
    }
    expect(services.listedBooks.list()).toEqual([expect.objectContaining({ title: "原子習慣", version: 1 })]);
  });


  it("answers visitors with the same 401 everywhere, whatever exists", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    const book = await (await send(app, "POST", "/api/listed-books", { title: "原子習慣" }, cookie)).json();
    const bodies = new Set<string>();
    const calls: [string, string, unknown?][] = [
      ["GET", "/api/listed-books"], ["GET", `/api/listed-books/${book.id}`], ["GET", "/api/listed-books/nope"],
      ["POST", "/api/listed-books", { title: "x" }],
      ["PATCH", `/api/listed-books/${book.id}`, { base: 1, title: "x" }], ["PATCH", "/api/listed-books/nope", { base: 1, title: "x" }],
      ["DELETE", `/api/listed-books/${book.id}`], ["DELETE", "/api/listed-books/nope"],
      ["PUT", `/api/listed-books/${book.id}/cover`, {}], ["PUT", "/api/listed-books/nope/cover", {}],
      ["PUT", `/api/listed-books/${book.id}/book`, { bookId: "x" }], ["DELETE", `/api/listed-books/${book.id}/book`],
    ];
    for (const [method, path, body] of calls) {
      const res = await send(app, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    expect(services.listedBooks.list()).toHaveLength(1);
  });

  it("adds, edits with a version check and deletes a book", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const created = await send(app, "POST", "/api/listed-books", { title: " 原子習慣 ", author: "James Clear", category: "自我成長" }, cookie);
    expect(created.status).toBe(201);
    const book = await created.json();
    expect(book).toMatchObject({ title: "原子習慣", author: "James Clear", category: "自我成長", percent: 0, version: 1 });

    const note = await (await send(app, "POST", "/api/articles", { title: "原子習慣 讀書筆記", body: "筆記" }, cookie)).json();
    const edited = await send(app, "PATCH", `/api/listed-books/${book.id}`, {
      base: 1, percent: 100, finishedMonth: "2024-03", notesArticleId: note.id,
    }, cookie);
    expect(edited.status).toBe(200);
    expect(await edited.json()).toMatchObject({ percent: 100, finishedMonth: "2024-03", notesArticleId: note.id, version: 2 });

    const stale = await send(app, "PATCH", `/api/listed-books/${book.id}`, { base: 1, percent: 10 }, cookie);
    expect(stale.status).toBe(409);
    expect((await stale.json()).current.percent).toBe(100);

    for (const [edit, error] of [[{ finishedMonth: "2024-13" }, "invalid_month"],
      [{ notesArticleId: "nope" }, "no_such_article"]] as const) {
      const res = await send(app, "PATCH", `/api/listed-books/${book.id}`, { base: 2, ...edit }, cookie);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe(error);
    }

    // the blog's shelf switch is gone, and so are ISBN and 備註 (2026-12-24)
    for (const gone of [{ isbn: "9789861755054" }, { note: "好書" }]) {
      const res = await send(app, "PATCH", `/api/listed-books/${book.id}`, { base: 2, ...gone }, cookie);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("invalid_body");
    }
    expect((await send(app, "PATCH", `/api/listed-books/${book.id}`, { isPublic: true }, cookie)).status).toBe(400);
    expect((await (await send(app, "GET", "/api/listed-books", undefined, cookie)).json()).map((b: { id: string }) => b.id)).toEqual([book.id]);

    expect((await send(app, "DELETE", `/api/listed-books/${book.id}`, undefined, cookie)).status).toBe(204);
    expect((await send(app, "GET", `/api/listed-books/${book.id}`, undefined, cookie)).status).toBe(404);
    expect(await (await send(app, "GET", "/api/listed-books", undefined, cookie)).json()).toEqual([]);
  });

  it("lets go of its notes once that article is deleted, so new notes can be made", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const book = await (await send(app, "POST", "/api/listed-books", { title: "神經可塑性" }, cookie)).json();
    const note = await (await send(app, "POST", "/api/articles", { title: "神經可塑性 讀書筆記", body: "筆記" }, cookie)).json();
    await send(app, "PATCH", `/api/listed-books/${book.id}`, { base: 1, notesArticleId: note.id }, cookie);
    expect((await send(app, "DELETE", `/api/articles/${note.id}`, undefined, cookie)).status).toBe(204);

    const got = await (await send(app, "GET", `/api/listed-books/${book.id}`, undefined, cookie)).json();
    expect(got.notesArticleId).toBeUndefined();
    expect((await (await send(app, "GET", "/api/listed-books", undefined, cookie)).json())[0].notesArticleId).toBeUndefined();

    const next = await (await send(app, "POST", "/api/articles", { title: "神經可塑性 讀書筆記", body: "" }, cookie)).json();
    const relinked = await send(app, "PATCH", `/api/listed-books/${book.id}`, { base: got.version, notesArticleId: next.id }, cookie);
    expect(await relinked.json()).toMatchObject({ notesArticleId: next.id });
  });

  it("takes only an article as its notes: a whiteboard is refused, and one linked before is kept but not shown", async () => {
    const { app, db } = makeApp();
    const cookie = await login(app);
    const book = await (await send(app, "POST", "/api/listed-books", { title: "系統思考" }, cookie)).json();
    const note = await (await send(app, "POST", "/api/articles", { title: "系統思考 筆記", body: "" }, cookie)).json();
    const space = await (await send(app, "POST", "/api/spaces", { name: "系統思考 白板" }, cookie)).json();

    const refused = await send(app, "PATCH", `/api/listed-books/${book.id}`, { base: 1, notesSpaceId: space.id }, cookie);
    expect([refused.status, (await refused.json()).error]).toEqual([400, "invalid_body"]);

    // a whiteboard linked before 2026-11-21 stays in the database, untouched by edits, and is never read back
    db.prepare("UPDATE listed_books SET notes_space_id = ? WHERE id = ?").run(space.id, book.id);
    const got = await (await send(app, "GET", `/api/listed-books/${book.id}`, undefined, cookie)).json();
    expect(got.notesSpaceId).toBeUndefined();
    expect(got.notesArticleId).toBeUndefined();
    const b = await (await send(app, "PATCH", `/api/listed-books/${book.id}`, { base: got.version, notesArticleId: note.id }, cookie)).json();
    expect(b.notesArticleId).toBe(note.id);
    expect("notesSpaceId" in b).toBe(false);
    expect(JSON.stringify(await (await send(app, "GET", "/api/listed-books", undefined, cookie)).json())).not.toContain(space.id);
    expect(db.prepare("SELECT notes_space_id AS s FROM listed_books WHERE id = ?").get(book.id)).toEqual({ s: space.id });
  });

  it("no longer has an ISBN or a 備註: what was kept before stays in the database, untouched by edits, and is never read back", async () => {
    const { app, db } = makeApp();
    const cookie = await login(app);
    const book = await (await send(app, "POST", "/api/listed-books", { title: "原子習慣" }, cookie)).json();
    db.prepare("UPDATE listed_books SET isbn = ?, note = ? WHERE id = ?").run("9789861755054", "好書", book.id);
    const got = await (await send(app, "GET", `/api/listed-books/${book.id}`, undefined, cookie)).json();
    expect("isbn" in got || "note" in got).toBe(false);
    const listed = JSON.stringify(await (await send(app, "GET", "/api/listed-books", undefined, cookie)).json());
    expect(listed).not.toContain("9789861755054");
    expect(listed).not.toContain("好書");
    const edited = await send(app, "PATCH", `/api/listed-books/${book.id}`, { base: got.version, percent: 50 }, cookie);
    expect(edited.status).toBe(200);
    expect(db.prepare("SELECT isbn, note FROM listed_books WHERE id = ?").get(book.id)).toEqual({ isbn: "9789861755054", note: "好書" });
  });

  it("takes a cover image, which is not an edit and no visitor gets", async () => {
    const { app, clock } = makeApp();
    const cookie = await login(app);
    const book = await (await send(app, "POST", "/api/listed-books", { title: "原子習慣" }, cookie)).json();
    const png = await sharp({ create: { width: 40, height: 60, channels: 3, background: "#336699" } }).png().toBuffer();
    clock.t += 1000;
    const put = (path: string, body: BodyInit, type: string) =>
      app.request(path, { method: "PUT", body, headers: { cookie, "content-type": type } });

    const res = await put(`/api/listed-books/${book.id}/cover`, new Uint8Array(png), "image/png");
    expect(res.status).toBe(200);
    const covered = await res.json();
    expect(covered).toMatchObject({ version: 1 });
    expect(covered.updatedAt).toBeGreaterThan(book.updatedAt);
    expect(covered.coverFileId).toEqual(expect.any(String));
    expect((await app.request(`/api/files/${covered.coverFileId}/thumb`, { headers: { cookie } })).status).toBe(200);
    // a visitor gets the same 404 as for a file that is not there
    const visitorSees = await app.request(`/api/files/${covered.coverFileId}/thumb`);
    const missing = await app.request("/api/files/nope/thumb");
    expect(visitorSees.status).toBe(404);
    expect(await visitorSees.text()).toBe(await missing.text());

    expect((await put(`/api/listed-books/${book.id}/cover`, new Uint8Array([1, 2, 3]), "image/png")).status).toBe(415);
    expect((await put(`/api/listed-books/${book.id}/cover`, "text", "text/plain")).status).toBe(415);
    expect((await put("/api/listed-books/nope/cover", new Uint8Array(png), "image/png")).status).toBe(404);
  });

  it("links an e-book (one book, one link) and takes the file off", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    const post = async (title: string) => (await send(app, "POST", "/api/listed-books", { title }, cookie)).json();
    const book = await post("原子習慣");
    const other = await post("另一本");
    const { book: ebook } = await services.books.upload({ data: makePdf({ pages: 1, title: "x" }), title: "x" });

    const linked = await send(app, "PUT", `/api/listed-books/${book.id}/book`, { bookId: ebook.id }, cookie);
    expect(linked.status).toBe(200);
    expect(await linked.json()).toMatchObject({ bookId: ebook.id, version: 1 });
    expect((await (await send(app, "GET", `/api/listed-books/${book.id}`, undefined, cookie)).json()).bookId).toBe(ebook.id);
    // one e-book, one link
    const twice = await send(app, "PUT", `/api/listed-books/${other.id}/book`, { bookId: ebook.id }, cookie);
    expect(twice.status).toBe(409);
    expect((await twice.json()).error).toBe("book_linked");
    // linking it again to the same one is fine
    expect((await send(app, "PUT", `/api/listed-books/${book.id}/book`, { bookId: ebook.id }, cookie)).status).toBe(200);
    const missing = await send(app, "PUT", `/api/listed-books/${other.id}/book`, { bookId: "nope" }, cookie);
    expect(missing.status).toBe(400);
    expect((await missing.json()).error).toBe("no_such_book");
    expect((await send(app, "PUT", "/api/listed-books/nope/book", { bookId: ebook.id }, cookie)).status).toBe(404);
    expect((await send(app, "PUT", `/api/listed-books/${other.id}/book`, {}, cookie)).status).toBe(400);

    // taking the file off deletes the e-book; the book stays, without a file
    const off = await send(app, "DELETE", `/api/listed-books/${book.id}/book`, undefined, cookie);
    expect(off.status).toBe(200);
    expect(await off.json()).not.toHaveProperty("bookId");
    expect(services.books.get(ebook.id)).toBeUndefined();
    expect((await send(app, "DELETE", `/api/listed-books/${book.id}/book`, undefined, cookie)).status).toBe(404);
  });

  it("deletes its e-book with the book (its highlights stay)", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    const book = await (await send(app, "POST", "/api/listed-books", { title: "A" }, cookie)).json();
    const { book: ebook } = await services.books.upload({ data: makePdf({ pages: 1, title: "y" }), title: "y" });
    await send(app, "PUT", `/api/listed-books/${book.id}/book`, { bookId: ebook.id }, cookie);
    expect((await send(app, "DELETE", `/api/listed-books/${book.id}`, undefined, cookie)).status).toBe(204);
    expect(services.books.get(ebook.id)).toBeUndefined();
  });
});
