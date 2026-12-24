import { describe, expect, it } from "vitest";
import type { WaitingProposal } from "@think/shared";
import { connect, json, login, makeApp } from "./helpers";
import { makeEpub, makePdf } from "../../web/e2e/book-fixtures";

/** the connector's books and highlights (docs/superpowers/specs/2026-12-05-books-highlights-cli-mcp-design.md) */

type Made = ReturnType<typeof makeApp> & { cookie: string; claude: string; reader: string };
const setup = async (): Promise<Made> => {
  const made = makeApp();
  const writer = await connect(made.app, { allowWrite: true });
  const reader = await connect(made.app);
  return { ...made, cookie: await login(made.app), claude: writer.tokens.access_token, reader: reader.tokens.access_token };
};
let rpcId = 0;
async function tool(m: Made, name: string, args: Record<string, unknown>, token = m.claude) {
  const res = await m.app.request("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } }),
  });
  expect(res.status).toBe(200);
  const body = await res.json();
  const text = body.result.content[0].text as string;
  return { isError: body.result.isError === true, text, value: body.result.isError ? undefined : JSON.parse(text) };
}
const owner = (m: Made, method: string, path: string, body?: unknown) =>
  m.app.request(path, body === undefined ? { method, headers: { cookie: m.cookie } } : { method, ...json(body, m.cookie) });

async function addBook(m: Made, title: string, file?: Uint8Array) {
  const listed = await (await owner(m, "POST", "/api/listed-books", { title })).json();
  if (!file) return { listedId: listed.id as string };
  const form = new FormData();
  form.set("listedBookId", listed.id);
  form.set("file", new Blob([new Uint8Array(file)]), "book");
  form.set("title", title);
  const book = (await (await m.app.request("/api/books", { method: "POST", body: form, headers: { cookie: m.cookie } })).json()).book;
  return { listedId: listed.id as string, ebookId: book.id as string };
}

describe("read_book", () => {
  it("reads a book by its title or ids, page by page, and finds words in it", async () => {
    const m = await setup();
    const pdf = await addBook(m, "快思慢想", makePdf({ pages: 3 }));
    const first = await tool(m, "read_book", { book: "快思慢想" });
    expect(first.value).toMatchObject({ book: { id: pdf.ebookId, title: "快思慢想", format: "pdf" }, unit: "page", total: 3, next: null });
    const two = await tool(m, "read_book", { book: pdf.listedId, from: 2, max: 1000 });
    expect(two.value.parts[0]).toMatchObject({ n: 2, text: expect.stringContaining("標記2") });
    const found = await tool(m, "read_book", { book: pdf.ebookId, find: "標記3" }, m.reader);
    expect(found.value.matches).toEqual([{ at: 3, snippet: expect.stringContaining("標記3") }]);
  });

  it("refuses a paper book and a book that is not there", async () => {
    const m = await setup();
    await addBook(m, "紙本書");
    expect((await tool(m, "read_book", { book: "紙本書" })).text).toContain("沒有電子書檔");
    expect((await tool(m, "read_book", { book: "沒有這本" })).text).toContain("找不到書");
  });
});

describe("add_highlights", () => {
  it("highlights words of a PDF, an EPUB and an article where they are, at once", async () => {
    const m = await setup();
    await addBook(m, "PDF", makePdf({ pages: 3 }));
    const epub = await addBook(m, "EPUB", makeEpub());
    const article = m.services.reading.createArticle({ title: "筆記", body: "第一段**重點**在這裡。\n" });
    const made = await tool(m, "add_highlights", { highlights: [
      { book: "PDF", quote: "標記2", color: "green" },
      { book: "EPUB", quote: "段落標記3-2" },
      { article: article.id, quote: "重點在這裡" },
      { source: "原子習慣 p.32", quote: "習慣是複利" },
    ] });
    expect(made.isError).toBe(false);
    expect(made.value).toMatchObject([
      { quote: "標記2", color: "green", where: "p.2" }, { where: "第 3 章", url: expect.stringContaining(`/books/${epub.ebookId}?at=`) },
      { quote: "重點在這裡" }, { quote: "習慣是複利", source: "原子習慣 p.32" },
    ]);
    const stored = made.value.map((h: { id: string }) => m.services.highlights.get(h.id)!.highlight);
    expect(stored.map((h: { locator?: { kind: string } }) => h.locator?.kind)).toEqual(["pdf", "epub", "article", undefined]);
    expect(made.value[0].mention).toBe(`[[${made.value[0].id}|標記2]]`);
    // the article was not changed (a highlight is no edit)
    expect(m.services.reading.getArticle(article.id)!.version).toBe(article.version);
  });

  it("makes none when one is not in the book, and none for a connection that may only read", async () => {
    const m = await setup();
    await addBook(m, "PDF", makePdf({ pages: 3 }));
    const refused = await tool(m, "add_highlights", { highlights: [{ book: "PDF", quote: "標記2" }, { book: "PDF", quote: "書裡沒有的句子" }] });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("第 2 條");
    expect(refused.text).toContain("找不到這段字");
    const readOnly = await tool(m, "add_highlights", { highlights: [{ book: "PDF", quote: "標記2" }] }, m.reader);
    expect(readOnly.isError).toBe(true);
    expect(m.services.highlights.recent(10)).toEqual([]);
  });
});

describe("a highlight put on a board", () => {
  it("is proposed; applied, the board shows the highlight's card; a second one, or on a mind map, is refused", async () => {
    const m = await setup();
    await addBook(m, "PDF", makePdf({ pages: 3 }));
    const [h] = (await tool(m, "add_highlights", { highlights: [{ book: "PDF", quote: "標記2" }] })).value;
    const space = m.services.spaces.create("讀書白板");
    const placed = await tool(m, "add_to_space", { space: space.id, items: [{ type: "highlight", highlight: h.id, x: 0, y: 0 }] });
    expect(placed.value).toMatchObject({ proposed: true });
    expect(m.services.canvas.open("owner", space.id)!.elements).toEqual([]);

    const read = await tool(m, "read_space", { space: space.id });
    expect(read.value.elements).toMatchObject([{ kind: "quote" }]);
    expect((await tool(m, "add_to_space", { space: space.id, items: [{ type: "highlight", highlight: h.id }] })).text).toContain("已經有");

    const [p] = ((await (await owner(m, "GET", "/api/proposals")).json()) as { waiting: WaitingProposal[] }).waiting;
    expect((await owner(m, "POST", `/api/spaces/${space.id}/ai/proposals/${p!.id}/apply`)).status).toBe(200);
    const [card] = m.services.canvas.open("owner", space.id)!.elements;
    expect(card).toMatchObject({ kind: "quote", cardId: h.id, text: expect.stringContaining("標記2") });
    expect((card!.data as { customData: Record<string, unknown> }).customData.highlight).toBeUndefined();
    expect(m.services.highlights.get(h.id)!.placements).toMatchObject([{ spaceId: space.id }]);

    const mind = m.services.spaces.create("心智圖", "mindmap");
    expect((await tool(m, "add_to_space", { space: mind.id, items: [{ type: "highlight", highlight: h.id }] })).text).toContain("心智圖");
  });

  it("is refused for a highlight that is not there", async () => {
    const m = await setup();
    const space = m.services.spaces.create("白板");
    expect((await tool(m, "add_to_space", { space: space.id, items: [{ type: "highlight", highlight: "nope" }] })).text).toContain("找不到畫線");
  });
});
