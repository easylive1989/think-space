import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";
import { makeEpub, makePdf } from "../../web/e2e/book-fixtures";

type App = ReturnType<typeof makeApp>["app"];
const send = (app: App, method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(path, body === undefined ? { method, headers: cookie ? { cookie } : {} } : { method, ...json(body, cookie) });

async function uploadBook(app: App, cookie: string, file: Uint8Array, name: string) {
  const listed = await (await send(app, "POST", "/api/listed-books", { title: name }, cookie)).json();
  const form = new FormData();
  form.set("listedBookId", listed.id);
  form.set("file", new Blob([new Uint8Array(file)]), name);
  form.set("title", name);
  const res = await app.request("/api/books", { method: "POST", body: form, headers: { cookie } });
  return (await res.json()).book as { id: string };
}

async function setUp() {
  const made = makeApp();
  const cookie = await login(made.app);
  const pdf = await uploadBook(made.app, cookie, makePdf({ pages: 4, outline: [{ title: "第二部", page: 2 }] }), "PDF 書");
  const epub = await uploadBook(made.app, cookie, makeEpub(), "EPUB 書");
  return { ...made, cookie, pdf, epub };
}

describe("a book's words", () => {
  it("reads a PDF by pages, from a page, and finds words in it", async () => {
    const { app, cookie, pdf } = await setUp();
    const all = await (await send(app, "GET", `/api/books/${pdf.id}/text`, undefined, cookie)).json();
    expect(all).toMatchObject({ book: { id: pdf.id, title: "PDF 書", format: "pdf" }, unit: "page", total: 4, toc: [{ title: "第二部", at: 2 }], next: null });
    expect(all.parts.map((p: { n: number }) => p.n)).toEqual([1, 2, 3, 4]);
    const two = await (await send(app, "GET", `/api/books/${pdf.id}/text?from=2&max=10`, undefined, cookie)).json();
    expect(two.parts).toEqual([{ n: 2, text: expect.stringMatching(/^第 2 頁/) }]);
    expect(two.next).toEqual({ from: 2, at: 10 });
    const found = await (await send(app, "GET", `/api/books/${pdf.id}/text?find=${encodeURIComponent("標記 3")}`, undefined, cookie)).json();
    expect(found.matches).toEqual([{ at: 3, snippet: expect.stringContaining("標記3") }]);
  });

  it("reads an EPUB by chapters, named", async () => {
    const { app, cookie, epub } = await setUp();
    const two = await (await send(app, "GET", `/api/books/${epub.id}/text?from=2&max=60000`, undefined, cookie)).json();
    expect(two).toMatchObject({ unit: "chapter", total: 3 });
    expect(two.parts[0]).toMatchObject({ n: 2, title: "第 2 章" });
    expect(two.parts[0].text).toContain("段落標記2-30");
  });

  it("answers a missing book with 404, and visitors with the same 401", async () => {
    const { app, cookie, pdf } = await setUp();
    expect((await send(app, "GET", "/api/books/nope/text", undefined, cookie)).status).toBe(404);
    const bodies = new Set<string>();
    for (const path of [`/api/books/${pdf.id}/text`, "/api/books/nope/text", `/api/books/${pdf.id}/text?find=x`]) {
      const res = await send(app, "GET", path);
      expect(res.status).toBe(401);
      bodies.add(await res.text());
    }
    expect(bodies.size).toBe(1);
  });
});

describe("a highlight found in a book or an article", () => {
  it("is placed in a PDF as the reader would, on the page its words are", async () => {
    const { app, cookie, pdf } = await setUp();
    const res = await send(app, "POST", "/api/highlights", { quote: "損失規避：失去的痛苦大於獲得的快樂。標記3", doc: { kind: "book", id: pdf.id }, locate: true }, cookie);
    expect(res.status).toBe(201);
    const item = await res.json();
    expect(item.highlight).toMatchObject({ where: "p.3", locator: { kind: "pdf", page: 3 }, quote: "損失規避：失去的痛苦大於獲得的快樂。標記3" });
  });

  it("takes the one on the page asked for, where the words are more than once", async () => {
    const { app, cookie, pdf } = await setUp();
    const item = await (await send(app, "POST", "/api/highlights", { quote: "定錨效應影響第一印象", doc: { kind: "book", id: pdf.id }, locate: true, near: 2 }, cookie)).json();
    expect(item.highlight.locator.page).toBe(2);
  });

  it("is placed in an EPUB with the CFI of its words, named by the chapter", async () => {
    const { app, cookie, epub } = await setUp();
    const item = await (await send(app, "POST", "/api/highlights", { quote: "段落標記2-3", doc: { kind: "book", id: epub.id }, locate: true }, cookie)).json();
    expect(item.highlight).toMatchObject({ where: "第 2 章", locator: { kind: "epub", cfi: expect.stringMatching(/^epubcfi\(\/6\/4!/) } });
  });

  it("is placed in an article by its words", async () => {
    const { app, cookie } = await setUp();
    const article = await (await send(app, "POST", "/api/articles", { title: "筆記", body: "# 標題\n\n第一段**重點**在這裡。\n\n第二段。" }, cookie)).json();
    const item = await (await send(app, "POST", "/api/highlights", { quote: "重點在這裡", doc: { kind: "article", id: article.id }, locate: true }, cookie)).json();
    expect(item.highlight).toMatchObject({ quote: "重點在這裡", locator: { kind: "article", start: 5, prefix: "標題第一段", suffix: "。第二段。" } });
  });

  it("is refused for words that are not there, writing nothing", async () => {
    const { app, cookie, pdf, services } = await setUp();
    const res = await send(app, "POST", "/api/highlights", { quote: "書裡沒有這句話", doc: { kind: "book", id: pdf.id }, locate: true }, cookie);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "quote_not_found" });
    expect(services.highlights.recent(10)).toEqual([]);
  });

  it("needs a book or article, and no place given", async () => {
    const { app, cookie, pdf } = await setUp();
    expect((await send(app, "POST", "/api/highlights", { quote: "x", locate: true }, cookie)).status).toBe(400);
    expect((await send(app, "POST", "/api/highlights", { quote: "x", doc: { kind: "book", id: pdf.id }, where: "p.1", locate: true }, cookie)).status).toBe(400);
  });
});
