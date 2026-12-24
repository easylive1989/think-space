import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestServer, think, TOKEN } from "./helpers";
import { makeEpub, makePdf } from "../../web/e2e/book-fixtures";

let url: string;
let stop: () => Promise<void>;
let pdfId: string;
let listedPaper: string;

const auth = { authorization: `Bearer ${TOKEN}` };
async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${url}${path}`, { method, headers: { ...auth, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  expect(res.ok, `${method} ${path}`).toBe(true);
  return res.json();
}
async function upload(file: Uint8Array, title: string) {
  const listed = await call("POST", "/api/listed-books", { title });
  const form = new FormData();
  form.set("listedBookId", listed.id);
  form.set("file", new Blob([new Uint8Array(file)]), title);
  form.set("title", title);
  const res = await fetch(`${url}/api/books`, { method: "POST", body: form, headers: auth });
  expect(res.ok).toBe(true);
  return { listed: listed.id as string, ebook: (await res.json()).book.id as string };
}
async function ok(args: string[], env?: Record<string, string>) {
  const r = await think(url, args, env ? { env } : {});
  expect(r.code, r.stderr).toBe(0);
  return r.json;
}

beforeAll(async () => {
  const s = await startTestServer();
  url = s.url;
  stop = () => s.server.shutdown();
  pdfId = (await upload(makePdf({ pages: 4 }), "測試 PDF")).ebook;
  await upload(makeEpub(), "測試 EPUB");
  listedPaper = (await call("POST", "/api/listed-books", { title: "紙本書" })).id;
});
afterAll(async () => { await stop(); });

describe("think and books", () => {
  it("lists the shelf, with the e-book of each that has one", async () => {
    const books = await ok(["books"]);
    expect(books).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "測試 PDF", ebook: expect.objectContaining({ id: pdfId, format: "pdf" }) }),
      expect.objectContaining({ id: listedPaper, title: "紙本書", ebook: null }),
    ]));
  });

  it("reads a book by title from a page, and finds words in it", async () => {
    const two = await ok(["book", "read", "測試 PDF", "--from", "2", "--max", "1000"]);
    expect(two).toMatchObject({ unit: "page", total: 4, url: `${url}/books/${pdfId}` });
    expect(two.parts[0]).toMatchObject({ n: 2, text: expect.stringContaining("第 2 頁") });
    const found = await ok(["book", "read", "測試 EPUB", "--find", "段落標記2-5"]);
    expect(found.matches).toEqual([{ at: 2, title: "第 2 章", snippet: expect.stringContaining("段落標記2-5") }]);
  });

  it("says a paper book has nothing to read", async () => {
    const r = await think(url, ["book", "read", "紙本書"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("沒有電子書檔");
  });
});

describe("think and highlights", () => {
  it("highlights a quote found in a book, and lists it with its mention", async () => {
    const made = await ok(["highlight", "add", "--book", "測試 PDF", "定錨效應影響第一印象。標記 2", "--color", "green"]);
    expect(made).toMatchObject({ quote: expect.stringContaining("定錨效應"), color: "green", where: "p.2", url: expect.stringContaining(`/books/${pdfId}?at=`) });
    expect(made.mention).toMatch(/^\[\[[^|]+\|定錨效應/);
    const listed = await ok(["highlights", "--book", "測試 PDF"]);
    expect(listed.map((h: { id: string }) => h.id)).toContain(made.id);
    // the highlight is where the reader paints it: on page 2
    const stored = await call("GET", `/api/highlights/${made.id}`);
    expect(stored.highlight.locator).toMatchObject({ kind: "pdf", page: 2 });
  });

  it("refuses a quote not in the book, and makes nothing", async () => {
    const before = (await ok(["highlights", "--book", "測試 PDF"])).length;
    const r = await think(url, ["highlight", "add", "--book", "測試 PDF", "書裡沒有的一段話"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("找不到這段字");
    expect(r.json).toEqual({ error: "quote_not_found" });
    expect((await ok(["highlights", "--book", "測試 PDF"])).length).toBe(before);
  });

  it("types a paper book's highlight with its source", async () => {
    const made = await ok(["highlight", "add", "--source", "紙本書 p.32", "手打的引文"]);
    expect(made).toMatchObject({ quote: "手打的引文", color: "yellow", source: "紙本書 p.32", doc: null });
  });

  it("places a highlight's card on a free board, as a proposal unless --yes", async () => {
    const made = await ok(["highlight", "add", "--book", "測試 EPUB", "段落標記1-3"]);
    const space = (await ok(["space", "create", "畫線的白板"])).space.id as string;
    const proposed = await think(url, ["highlight", "place", made.id, "--space", space], { env: { THINK_YES: "" } });
    expect(proposed.code, proposed.stderr).toBe(0);
    expect(proposed.json.proposed).toMatchObject({ places: 1 });
    expect((await ok(["read", space])).elements).toEqual([]);

    const other = (await ok(["space", "create", "直接放的白板"])).space.id as string;
    await ok(["highlight", "place", made.id, "--space", other]);
    const [card] = (await ok(["read", other])).elements;
    expect(card).toMatchObject({ kind: "quote", highlight: { id: made.id } });
    const again = await think(url, ["highlight", "place", made.id, "--space", other]);
    expect(again.code).toBe(1);
    expect(again.stderr).toContain("一個白板只放一張");
  });

  it("puts a highlight's card with apply, and refuses a mind map", async () => {
    const made = await ok(["highlight", "add", "--book", "測試 EPUB", "段落標記3-7"]);
    const space = (await ok(["space", "create", "apply 的白板"])).space.id as string;
    await think(url, ["apply", space, "-"], { stdin: JSON.stringify([{ op: "add", type: "highlight", highlight: made.id, x: 0, y: 0 }]) })
      .then((r) => expect(r.code, r.stderr).toBe(0));
    expect((await ok(["read", space])).elements).toEqual([expect.objectContaining({ kind: "quote", highlight: expect.objectContaining({ id: made.id }) })]);
    const mind = (await call("POST", "/api/spaces", { name: "心智圖", kind: "mindmap" })).id as string;
    const r = await think(url, ["highlight", "place", made.id, "--space", mind]);
    expect(r.code).not.toBe(0);
    expect(r.stderr).toMatch(/自由白板|心智圖/);
  });
});
