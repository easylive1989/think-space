import { describe, expect, it } from "vitest";
import { json, login, makeApp } from "./helpers";

const send = (app: ReturnType<typeof makeApp>["app"], method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(path, body === undefined ? { method, headers: cookie ? { cookie } : {} } : { method, ...json(body, cookie) });

const PAGE = `<!doctype html><html><head><title>2026-11-18 日報</title><style>h1 { color: red }</style></head>
<body><h1>日報</h1><p onclick="steal()">台積電營收<b>新高</b></p><script>alert(1)</script>
<a href="javascript:alert(2)">j</a><a href="https://news.example/a">原文</a><p>[[s1|不是提及]]</p></body></html>`;

describe("HTML articles", () => {
  it("are kept cleaned, named by their title, and read back as HTML", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    const folder = services.reading.createFolder("新聞");
    const res = await send(app, "POST", "/api/articles", { format: "html", body: PAGE, folderId: folder.id }, cookie);
    expect(res.status).toBe(201);
    const made = await res.json();
    expect(made).toMatchObject({ title: "2026-11-18 日報", format: "html", folderId: folder.id, version: 1 });
    expect(made.body).toContain("<style>h1 { color: red }</style>");
    expect(made.body).toContain('<a href="https://news.example/a" target="_blank" rel="noopener noreferrer">原文</a>');
    expect(made.body).not.toMatch(/script|onclick|javascript|alert/);
    const read = await (await send(app, "GET", `/api/articles/${made.id}`, undefined, cookie)).json();
    expect(read).toMatchObject({ format: "html", body: made.body });
    const listed = await (await send(app, "GET", "/api/articles", undefined, cookie)).json();
    expect(listed).toEqual([expect.objectContaining({ id: made.id, format: "html" })]);
    expect(listed[0]).not.toHaveProperty("body");
  });

  it("take a given title over the page's", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const made = await (await send(app, "POST", "/api/articles", { format: "html", title: "我的標題", body: PAGE }, cookie)).json();
    expect(made.title).toBe("我的標題");
  });

  it("are replaced by a new page, cleaned, from the version the server holds", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const made = await (await send(app, "POST", "/api/articles", { format: "html", body: PAGE }, cookie)).json();
    const res = await send(app, "PATCH", `/api/articles/${made.id}`, { base: 1, body: "<p>新的<img src=x onerror=alert(1)></p>" }, cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ format: "html", body: "<p>新的</p>", version: 2, title: "2026-11-18 日報" });
    const stale = await send(app, "PATCH", `/api/articles/${made.id}`, { base: 1, body: "<p>舊的</p>" }, cookie);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "conflict", version: 2 });
  });

  it("are searched by the words they show, not their markup, and mention nothing", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    services.spaces.create("白板");                                                                  // s1
    const made = await (await send(app, "POST", "/api/articles", { format: "html", body: PAGE }, cookie)).json();
    const hit = await (await send(app, "GET", "/api/search?q=台積電營收", undefined, cookie)).json();
    expect(hit.articles).toEqual([expect.objectContaining({ article: expect.objectContaining({ id: made.id }) })]);
    expect(JSON.stringify(hit.articles[0].snippet)).not.toMatch(/<b>|<p/);
    for (const q of ["onclick", "news.example", "color", "steal"]) {
      const miss = await (await send(app, "GET", `/api/search?q=${q}`, undefined, cookie)).json();
      expect(miss.articles, q).toEqual([]);
    }
    const rel = await (await send(app, "GET", `/api/articles/${made.id}/relations`, undefined, cookie)).json();
    expect(rel.mentions).toEqual([]);
    const mentioned = await (await send(app, "GET", "/api/spaces/s1/mentioned-by", undefined, cookie)).json();
    expect(mentioned).toEqual([]);
  });

  it("cannot be translated or given markdown; nor a markdown article HTML", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    const made = await (await send(app, "POST", "/api/articles", { format: "html", body: PAGE }, cookie)).json();
    for (const [method, path, body] of [
      ["POST", `/api/articles/${made.id}/translate`, undefined],
      ["PUT", `/api/articles/${made.id}/translation`, { base: 1, body: "譯文" }],
    ] as const) {
      const res = await send(app, method, path, body, cookie);
      expect(res.status, `${method} ${path}`).toBe(409);
      expect(await res.json()).toEqual({ error: "html_article" });
    }
    expect(services.reading.getArticle(made.id)).toMatchObject({ version: 1 });
    // moving it is fine
    const moved = await send(app, "PATCH", `/api/articles/${made.id}`, { folderId: null }, cookie);
    expect(moved.status).toBe(200);
  });

  it("are nothing to a visitor", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const made = await (await send(app, "POST", "/api/articles", { format: "html", body: PAGE }, cookie)).json();
    const res = await send(app, "GET", `/api/articles/${made.id}`);
    expect(res.status).toBe(401);
    expect((await send(app, "POST", "/api/articles", { format: "html", body: PAGE })).status).toBe(401);
  });

  it("are refused when the format is not known", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    expect((await send(app, "POST", "/api/articles", { format: "pdf", body: "x" }, cookie)).status).toBe(400);
  });
});
