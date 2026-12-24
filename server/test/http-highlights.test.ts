import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";
import { makePdf } from "../../web/e2e/book-fixtures";

type App = ReturnType<typeof makeApp>["app"];
const send = (app: App, method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(path, body === undefined ? { method, headers: cookie ? { cookie } : {} } : { method, ...json(body, cookie) });

async function withBook() {
  const made = makeApp();
  const cookie = await login(made.app);
  const { book } = await made.services.books.upload({ data: makePdf({ pages: 3 }), title: "快思慢想" });
  const space = made.services.spaces.create("讀書會");
  return { ...made, cookie, book, space };
}

describe("highlights API", () => {
  it("answers visitors with the same 401 everywhere, whatever exists", async () => {
    const { app, book, space, services } = await withBook();
    const { highlight } = services.highlights.create({ quote: "q", doc: { kind: "book", id: book.id }, locator: { kind: "pdf", page: 1 } });
    const note = services.reading.createArticle({ title: "筆記", body: "x" });
    const bodies = new Set<string>();
    const calls: [string, string, unknown?][] = [
      ["GET", "/api/highlights"], ["GET", `/api/highlights?doc=${book.id}`], ["GET", `/api/highlights/${highlight.id}`],
      ["GET", "/api/highlights/nope"], ["POST", "/api/highlights", { quote: "q" }],
      ["PATCH", `/api/highlights/${highlight.id}`, { base: 1, color: "pink" }], ["PATCH", "/api/highlights/nope", { base: 1, color: "pink" }],
      ["DELETE", `/api/highlights/${highlight.id}`], ["DELETE", "/api/highlights/nope"],
      ["POST", `/api/spaces/${space.id}/highlights`, { highlightId: highlight.id }], ["POST", "/api/spaces/nope/highlights", { highlightId: "nope" }],
      ["POST", `/api/articles/${note.id}/highlights`, { highlightId: highlight.id }], ["POST", "/api/articles/nope/highlights", { highlightId: "nope" }],
    ];
    for (const [method, path, body] of calls) {
      const res = await send(app, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    expect(services.highlights.get(highlight.id)).toMatchObject({ highlight: { color: "yellow" }, placements: [] });
    expect(services.reading.getArticle(note.id)).toMatchObject({ body: "x", version: 1 });
    expect((await app.request(`/api/elements/lookup?ids=${highlight.id},nope`)).status).toBe(401);
  });

  it("makes, lists, changes and deletes highlights", async () => {
    const { app, cookie, book } = await withBook();
    const made = await send(app, "POST", "/api/highlights", {
      quote: " 系統一 ", color: "green", doc: { kind: "book", id: book.id }, locator: { kind: "pdf", page: 2 }, where: "p.2",
    }, cookie);
    expect(made.status).toBe(201);
    const item = await made.json();
    expect(item).toMatchObject({ highlight: { quote: "系統一", color: "green", version: 1 }, label: "快思慢想 p.2", placements: [] });
    const id = item.highlight.id;
    expect(await (await send(app, "GET", `/api/highlights?doc=${book.id}`, undefined, cookie)).json()).toEqual([item]);
    expect(await (await send(app, "GET", "/api/highlights", undefined, cookie)).json()).toEqual([item]);
    expect(await (await send(app, "GET", `/api/highlights/${id}`, undefined, cookie)).json()).toEqual(item);

    const changed = await send(app, "PATCH", `/api/highlights/${id}`, { base: 1, color: "pink" }, cookie);
    expect(await changed.json()).toMatchObject({ highlight: { color: "pink", version: 2 } });
    const stale = await send(app, "PATCH", `/api/highlights/${id}`, { base: 1, color: "blue" }, cookie);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: "conflict", highlight: { highlight: { color: "pink", version: 2 } } });
    // made in a reader: its words are the book's
    const locked = await send(app, "PATCH", `/api/highlights/${id}`, { base: 2, quote: "別的字" }, cookie);
    expect(locked.status).toBe(400);
    expect(await locked.json()).toEqual({ error: "locked" });

    expect((await send(app, "DELETE", `/api/highlights/${id}`, undefined, cookie)).status).toBe(200);
    expect((await send(app, "GET", `/api/highlights/${id}`, undefined, cookie)).status).toBe(404);
    expect((await send(app, "DELETE", `/api/highlights/${id}`, undefined, cookie)).status).toBe(404);
  });

  it("finds highlights by their words, what they are from or their source, as listed", async () => {
    const { app, cookie, book, services } = await withBook();
    const one = services.highlights.create({ quote: "系統一運作快速", doc: { kind: "book", id: book.id }, locator: { kind: "pdf", page: 2 }, where: "p.2" });
    const two = services.highlights.create({ quote: "習慣是複利", source: "原子習慣 p.32" });
    const find = async (q: string) => (await send(app, "GET", `/api/highlights?q=${encodeURIComponent(q)}`, undefined, cookie)).json();
    expect(await find("系統一")).toEqual([one]);
    expect(await find("快思慢想")).toEqual([one]);
    expect(await find("原子習慣")).toEqual([two]);
    expect(await find("沒有這個")).toEqual([]);
    // nothing to look for: the newest
    expect((await find(" ")).map((i: { highlight: { id: string } }) => i.highlight.id)).toEqual([two.highlight.id, one.highlight.id]);
    expect((await send(app, "GET", "/api/highlights?q=%E7%B3%BB%E7%B5%B1")).status).toBe(401);
  });

  it("refuses what does not hang together", async () => {
    const { app, cookie, book } = await withBook();
    for (const body of [
      { quote: "  " }, {}, { quote: "q", color: "red" }, { quote: "q", locator: { kind: "pdf", page: 1 } },
      { quote: "q", doc: { kind: "book", id: book.id }, locator: { kind: "epub", cfi: "epubcfi(/6/2)" } },
      { quote: "q", doc: { kind: "book", id: book.id }, source: "x" },
      { quote: "q", doc: { kind: "article", id: "a" }, locator: { kind: "article", start: -1, prefix: "", suffix: "" } },
    ]) expect((await send(app, "POST", "/api/highlights", body, cookie)).status, JSON.stringify(body)).toBe(400);
    const missing = await send(app, "POST", "/api/highlights", { quote: "q", doc: { kind: "book", id: "nope" } }, cookie);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "doc_not_found" });
    expect((await send(app, "PATCH", "/api/highlights/nope", { base: 1, color: "pink" }, cookie)).status).toBe(404);
  });

  it("puts a highlight into a space once", async () => {
    const { app, cookie, space, services } = await withBook();
    const { highlight } = services.highlights.create({ quote: "紙本的字", source: "原子習慣 p.32" });
    const res = await send(app, "POST", `/api/spaces/${space.id}/highlights`, { highlightId: highlight.id, center: { x: 100, y: 50 } }, cookie);
    expect(res.status).toBe(200);
    const placed = await res.json();
    expect(placed).toMatchObject({ element: { kind: "quote", spaceId: space.id, text: "紙本的字\n\n— 原子習慣 p.32", cardId: highlight.id }, revision: expect.any(Number) });
    const again = await send(app, "POST", `/api/spaces/${space.id}/highlights`, { highlightId: highlight.id }, cookie);
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "already_in_space" });
    expect((await send(app, "POST", `/api/spaces/${space.id}/highlights`, { highlightId: "nope" }, cookie)).status).toBe(404);
    expect((await send(app, "POST", "/api/spaces/nope/highlights", { highlightId: highlight.id }, cookie)).status).toBe(404);
    expect((await send(app, "POST", `/api/spaces/${space.id}/highlights`, { highlightId: "a b" }, cookie)).status).toBe(400);
  });


  it("puts a highlight at the end of an article (送到文章), refusing what cannot take it", async () => {
    const { app, cookie, book, services } = await withBook();
    const { highlight } = services.highlights.create({ quote: "系統一", doc: { kind: "book", id: book.id }, locator: { kind: "pdf", page: 2 }, where: "p.2" });
    const note = services.reading.createArticle({ title: "筆記", body: "我的想法。" });
    const res = await send(app, "POST", `/api/articles/${note.id}/highlights`, { highlightId: highlight.id }, cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: note.id, version: 2, body: `我的想法。\n\n> 系統一\n>\n> — [[${highlight.id}|快思慢想 p.2]]\n` });
    const page = services.reading.createArticle({ body: "", html: { html: "<p>x</p>" } });
    const answers = await Promise.all([
      send(app, "POST", `/api/articles/nope/highlights`, { highlightId: highlight.id }, cookie),
      send(app, "POST", `/api/articles/${note.id}/highlights`, { highlightId: "nope" }, cookie),
      send(app, "POST", `/api/articles/${page.id}/highlights`, { highlightId: highlight.id }, cookie),
      send(app, "POST", `/api/articles/${note.id}/highlights`, {}, cookie),
    ]);
    expect(await Promise.all(answers.map(async (r) => [r.status, (await r.json()).error])))
      .toEqual([[404, "not_found"], [404, "highlight_not_found"], [409, "html_article"], [400, "invalid_body"]]);
  });
});
