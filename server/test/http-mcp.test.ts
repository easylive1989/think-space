import { describe, it, expect } from "vitest";
import { connect, makeApp, login } from "./helpers";

type App = ReturnType<typeof makeApp>["app"];
const API_TOKEN = "k".repeat(40);
let rpcId = 0;
async function rpc(app: App, token: string | undefined, method: string, params: Record<string, unknown> = {}, extra: Record<string, string> = {}) {
  return app.request("/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json", accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
}
async function call(app: App, token: string, name: string, args: Record<string, unknown> = {}) {
  const res = await rpc(app, token, "tools/call", { name, arguments: args });
  expect(res.status).toBe(200);
  const body = await res.json();
  const text = body.result.content[0].text as string;
  return { isError: body.result.isError === true, text, value: body.result.isError ? undefined : JSON.parse(text) };
}

describe("/mcp: what Claude is told", () => {
  it("speaks of the owner by no name: every site has its own", async () => {
    const { app } = makeApp({ apiToken: API_TOKEN });
    const init = await rpc(app, API_TOKEN, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    const { instructions } = (await init.json()).result as { instructions: string };
    const { tools } = (await (await rpc(app, API_TOKEN, "tools/list")).json()).result as { tools: { name: string }[] };
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(["list_library", "create_space", "upload_page"]));
    expect(instructions).toContain("Think Space");
    expect((instructions + JSON.stringify(tools)).match(/Paul|thinkspace\.page/g)).toBeNull();
  });
});

describe("/mcp: who gets in", () => {
  it("answers anyone without a good token with the same 401, pointing at the login", async () => {
    const { app } = makeApp({ apiToken: API_TOKEN });
    const cookie = await login(app);
    const answers = [
      await rpc(app, undefined, "tools/list"),
      await rpc(app, undefined, "tools/list", {}, { cookie }),
      await rpc(app, "tsa_madeup", "tools/list"),
      await rpc(app, "w".repeat(40), "tools/list"),
    ];
    for (const res of answers) {
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe('Bearer resource_metadata="https://localhost/.well-known/oauth-protected-resource/mcp", scope="think"');
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
  });

  it("lets in the connector's access token, until it is disconnected", async () => {
    const { app } = makeApp();
    const { tokens, cookie } = await connect(app);
    expect((await rpc(app, tokens.access_token, "tools/list")).status).toBe(200);
    const [conn] = await (await app.request("/api/oauth/connections", { headers: { cookie } })).json();
    await app.request(`/api/oauth/connections/${conn.id}`, { method: "DELETE", headers: { cookie } });
    expect((await rpc(app, tokens.access_token, "tools/list")).status).toBe(401);
  });

  it("lets in the site's API token (Claude Code with a header)", async () => {
    const { app } = makeApp({ apiToken: API_TOKEN });
    expect((await rpc(app, API_TOKEN, "tools/list")).status).toBe(200);
  });

  it("is shut by 登出所有裝置", async () => {
    const { app } = makeApp();
    const { tokens, cookie } = await connect(app);
    await app.request("/api/auth/logout-all", { method: "POST", headers: { cookie } });
    expect((await rpc(app, tokens.access_token, "tools/list")).status).toBe(401);
  });
});

describe("/mcp: tools", () => {
  const setup = () => {
    const made = makeApp({ apiToken: API_TOKEN });
    const { services } = made;
    const space = services.spaces.create("快思慢想");
    services.canvas.save(space.id, { upserts: [{ id: "c1", kind: "sticky", text: "系統一很快，系統二很慢", data: { x: 0, y: 0, width: 200, height: 100, backgroundColor: "#fff" } }], deletes: [] });
    const folder = services.reading.createFolder("讀書");
    const sub = services.reading.createFolder("心理學", folder.id);
    const article = services.reading.createArticle({ title: "雙系統筆記", body: `提到 [[c1|卡片]] 與系統二`, folderId: sub.id });
    services.reading.createArticle({ title: "未分類的", body: "x" });
    return { ...made, space, article };
  };

  it("lists the reading tools, marked so", async () => {
    const { app } = setup();
    const body = await (await rpc(app, API_TOKEN, "tools/list")).json();
    const tools = body.result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
    expect(tools.filter((t) => t.annotations.readOnlyHint).map((t) => t.name).sort()).toEqual([
      "list_articles", "list_books", "list_folders", "list_highlights", "list_inbox", "list_library", "list_spaces", "list_todos", "lookup", "read_article",
      "read_book", "read_space", "search",
    ]);
  });

  it("tells Claude to draw with Excalidraw elements and the library, keeping cards for the concepts that matter most", async () => {
    const { app } = setup();
    const init = await (await rpc(app, API_TOKEN, "initialize", {
      protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" },
    })).json();
    expect(init.result.instructions).toContain("優先用 Excalidraw 的原生元件");
    expect(init.result.instructions).toContain("卡片（便利貼）只在那個概念非常重要時才用");
    const body = await (await rpc(app, API_TOKEN, "tools/list")).json();
    const described = (name: string) => (body.result.tools as { name: string; description: string }[]).find((t) => t.name === name)?.description;
    expect(described("add_to_space")).toContain("只在那個概念非常重要時才用");
    expect(described("list_library")).toContain("卡片（便利貼）只給非常重要的概念");
  });

  it("searches like the site, hidden spaces and articles too", async () => {
    const { app } = setup();
    const { value } = await call(app, API_TOKEN, "search", { query: "系統二" });
    expect(value.cards).toEqual([expect.objectContaining({ id: "c1", kind: "sticky", space: "快思慢想" })]);
    expect(value.articles.map((a: { title: string }) => a.title)).toContain("雙系統筆記");
  });

  it("lists spaces and reads one by name or id", async () => {
    const { app, space } = setup();
    const spaces = (await call(app, API_TOKEN, "list_spaces")).value;
    expect(spaces).toEqual([expect.objectContaining({ id: space.id, name: "快思慢想", url: `https://localhost/s/${space.id}` })]);
    for (const ref of ["快思慢想", space.id]) {
      const { value } = await call(app, API_TOKEN, "read_space", { space: ref });
      expect(value.space).toEqual({ id: space.id, name: "快思慢想" });
      expect(value.elements).toEqual([expect.objectContaining({ kind: "sticky", id: "c1", text: "系統一很快，系統二很慢", x: 0, width: 200 })]);
    }
    const missing = await call(app, API_TOKEN, "read_space", { space: "沒有這個" });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("找不到白板");
  });

  it("lists folders and articles, and reads one", async () => {
    const { app, article } = setup();
    expect((await call(app, API_TOKEN, "list_folders")).value.map((f: { path: string }) => f.path)).toEqual(["讀書", "讀書/心理學"]);
    const inFolder = (await call(app, API_TOKEN, "list_articles", { folder: "讀書/心理學" })).value;
    expect(inFolder.map((a: { title: string }) => a.title)).toEqual(["雙系統筆記"]);
    const unfiled = (await call(app, API_TOKEN, "list_articles", { unfiled: true })).value;
    expect(unfiled.map((a: { title: string }) => a.title)).toEqual(["未分類的"]);
    const read = (await call(app, API_TOKEN, "read_article", { article: article.id })).value;
    expect(read).toMatchObject({ title: "雙系統筆記", folder: "讀書/心理學", body: "提到 [[c1|卡片]] 與系統二", mentions: ["c1"], url: `https://localhost/read/${article.id}` });
    expect(read).not.toHaveProperty("hasTranslation");
  });

  it("looks up what a mention points at", async () => {
    const { app, space } = setup();
    const [found] = (await call(app, API_TOKEN, "lookup", { ids: ["c1"] })).value;
    expect(found).toMatchObject({ id: "c1", status: "ok", spaceId: space.id });
  });

  it("lists the todos to do, or the ended ones with what came of those done", async () => {
    const { app, services } = setup();
    const open = services.todos.add("還沒做的");
    const done = services.todos.add("做完的");
    const dropped = services.todos.add("不做的");
    services.todos.change(done.id, 1, { state: "done", result: "寫好了" });
    services.todos.change(dropped.id, 1, { state: "done", result: "其實沒有" });
    services.todos.change(dropped.id, 2, { state: "dropped" });
    const { tokens } = await connect(app);
    const toDo = (await call(app, tokens.access_token, "list_todos")).value;
    expect(toDo).toEqual({ url: "https://localhost/inbox/todos", todos: [{ id: open.id, text: "還沒做的", state: "open", createdAt: expect.any(String) }] });
    const ended = (await call(app, tokens.access_token, "list_todos", { state: "ended" })).value.todos as { id: string }[];
    expect(ended).toHaveLength(2);
    expect(ended.find((t) => t.id === done.id)).toMatchObject({ state: "done", result: "寫好了", endedAt: expect.any(String) });
    expect(ended.find((t) => t.id === dropped.id)).toMatchObject({ state: "dropped" });
    expect(ended.find((t) => t.id === dropped.id)).not.toHaveProperty("result");
  });

  it("reads the inbox, the books and the highlights", async () => {
    const { app, services } = setup();
    services.listedBooks.create({ title: "原子習慣", author: "James Clear" });
    services.highlights.create({ quote: "習慣是複利", source: "原子習慣 p.32" });
    expect((await call(app, API_TOKEN, "list_inbox")).value).toEqual([]);
    expect((await call(app, API_TOKEN, "list_books")).value).toEqual([expect.objectContaining({ title: "原子習慣", author: "James Clear", ebook: null })]);
    expect((await call(app, API_TOKEN, "list_highlights")).value).toEqual([expect.objectContaining({ quote: "習慣是複利", doc: null })]);
  });
});

describe("/mcp: only POST", () => {
  it("answers GET and DELETE with 405, so a client does not keep reopening a stream that ends at once", async () => {
    const { app } = makeApp({ apiToken: API_TOKEN });
    for (const method of ["GET", "DELETE"]) {
      const res = await app.request("/mcp", { method, headers: { authorization: `Bearer ${API_TOKEN}`, accept: "text/event-stream" } });
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("POST");
    }
  });

  it("takes the address with a trailing slash too", async () => {
    const { app } = makeApp({ apiToken: API_TOKEN });
    const res = await app.request("/mcp/", {
      method: "POST", headers: { authorization: `Bearer ${API_TOKEN}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(res.status).toBe(200);
  });
});

describe("/mcp: the library (素材庫)", () => {
  it("lists the items of the library: what each is, and whether it can be placed; filtered by a word", async () => {
    const { app, services } = makeApp({ apiToken: API_TOKEN });
    services.library.save([
      { id: "db", name: "資料庫", status: "unpublished", created: 1, elements: [
        { id: "r", type: "rectangle", x: 0, y: 0, width: 100, height: 80, isDeleted: false },
        { id: "t", type: "text", x: 10, y: 10, width: 30, height: 20, text: "MySQL", isDeleted: false },
      ] },
      { id: "pic", status: "unpublished", created: 2, elements: [{ id: "i", type: "image", x: 0, y: 0, width: 10, height: 10 }] },
    ], 0);
    const all = (await call(app, API_TOKEN, "list_library")).value;
    expect(all).toEqual({ total: 2, items: [
      { id: "db", name: "資料庫", width: 100, height: 80, elements: 2, shapes: { rectangle: 1, text: 1 }, texts: ["MySQL"], placeable: true },
      expect.objectContaining({ id: "pic", name: null, placeable: false, reason: expect.stringContaining("圖片") }),
    ] });
    expect((await call(app, API_TOKEN, "list_library", { query: "mysql" })).value.items.map((i: { id: string }) => i.id)).toEqual(["db"]);
    expect((await call(app, API_TOKEN, "list_library", { limit: 1 })).value).toMatchObject({ total: 2, items: [{ id: "db" }] });
  });
});
