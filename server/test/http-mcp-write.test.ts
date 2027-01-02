import { describe, it, expect } from "vitest";
import { connect, makeApp } from "./helpers";
import { ImportError, type PageReader } from "../src/application/page-reader";
import type { FeedReader } from "../src/application/feed-reader";

type App = ReturnType<typeof makeApp>["app"];
const API_TOKEN = "k".repeat(40);
let rpcId = 0;
async function call(app: App, token: string, name: string, args: Record<string, unknown> = {}) {
  const res = await app.request("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, "x-think-apply": "yes" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } }),
  });
  expect(res.status).toBe(200);
  const body = await res.json();
  const text = body.result.content[0].text as string;
  return { isError: body.result.isError === true, text, value: body.result.isError ? undefined : JSON.parse(text) };
}

const pageReader: PageReader = {
  async read(url) {
    if (url.includes("broken")) throw new ImportError("fetch_failed");
    return { url, title: "存下的網頁", markdown: "網頁內文\n" };
  },
};
const feedReader: FeedReader = {
  async discover(url) {
    return { url, feed: { title: "部落格", items: [
      { guid: "1", url: "https://blog.example/1", title: "第一篇", summary: "摘要" },
      { guid: "2", url: "https://blog.example/2", title: "第二篇", summary: "摘要" },
      { guid: "3", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", title: "影片", summary: "" },
    ] } };
  },
  async fetch() { return { status: "unchanged" }; },
  async readTranscript() { return ""; },
  async parseOpml() { return []; },
};
const setup = () => makeApp({ apiToken: API_TOKEN, pageReader, feedReader });

describe("/mcp writing: who may", () => {
  it("lists the writing tools, none of them deleting anything", async () => {
    const { app } = setup();
    const res = await app.request("/mcp", {
      method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${API_TOKEN}`, "x-think-apply": "yes" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const tools = (await res.json()).result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
    const writing = tools.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name).sort();
    expect(writing).toEqual([
      "add_highlights", "add_to_inbox", "add_to_loopdiagram", "add_to_mindmap", "add_to_space", "add_todo", "create_folder", "create_note", "create_space",
      "edit_article", "keep_article", "move_article", "save_inbox_item", "save_url", "skip_inbox_item", "unskip_inbox_item", "update_card",
      "update_loopdiagram", "update_mindmap", "upload_image", "upload_page",
    ]);
    expect(tools.some((t) => /delete|remove/.test(t.name))).toBe(false);
  });

  it("refuses a connection allowed to read only, changing nothing", async () => {
    const { app, services } = setup();
    const space = services.spaces.create("白板");
    const article = services.reading.createArticle({ title: "原本", body: "原文" });
    await services.feeds.subscribe("https://blog.example/feed");
    const [item] = services.feeds.inbox();
    const { tokens } = await connect(app);
    const attempts: [string, Record<string, unknown>][] = [
      ["create_note", { title: "新筆記", body: "x" }],
      ["edit_article", { article: article.id, version: article.version, body: "改了" }],
      ["move_article", { article: article.id, unfiled: true }],
      ["create_folder", { name: "新資料夾" }],
      ["save_url", { url: "https://example.com/a" }],
      ["save_inbox_item", { id: item!.id }],
      ["keep_article", { id: item!.id }],
      ["add_to_inbox", { body: "x" }],
      ["add_todo", { text: "不該出現的待辦" }],
      ["skip_inbox_item", { id: item!.id }],
      ["unskip_inbox_item", { id: item!.id }],
      ["create_space", { name: "新白板" }],
      ["add_to_space", { space: space.id, items: [{ type: "sticky", text: "x" }] }],
      ["add_to_space", { space: space.id, items: [{ type: "library", item: "lib" }] }],
      ["upload_page", { html: "<p>x</p>" }],
      ["add_to_space", { space: space.id, items: [{ type: "page", page: "pg1" }] }],
    ];
    for (const [name, args] of attempts) {
      const r = await call(app, tokens.access_token, name, args);
      expect(r.isError, name).toBe(true);
      expect(r.text).toContain("只能讀");
    }
    expect(services.reading.listArticles().map((a) => a.title)).toEqual(["原本"]);
    expect(services.reading.getArticle(article.id)?.body).toBe("原文");
    expect(services.reading.folders()).toEqual([]);
    expect(services.spaces.list().map((s) => s.name)).toEqual(["白板"]);
    expect(services.canvas.open(space.id)?.elements).toEqual([]);
    expect(services.feeds.inbox()).toHaveLength(3);
    expect(services.todos.open()).toEqual([]);
  });

  it("lets a connection allowed to write, and the site's API token, write", async () => {
    const { app, services } = setup();
    const { tokens } = await connect(app, { allowWrite: true });
    expect((await call(app, tokens.access_token, "create_note", { title: "來自 Claude", body: "內容" })).isError).toBe(false);
    expect((await call(app, API_TOKEN, "create_note", { title: "來自 Claude Code", body: "內容" })).isError).toBe(false);
    expect(services.reading.listArticles().map((a) => a.title).sort()).toEqual(["來自 Claude", "來自 Claude Code"]);
  });
});

describe("/mcp writing: 待辦", () => {
  it("adds one at once, on one line, and lists it as the site does", async () => {
    const { app, services } = setup();
    const { tokens } = await connect(app, { allowWrite: true });
    const added = (await call(app, tokens.access_token, "add_todo", { text: "  整理\n讀書筆記 " })).value;
    const [todo] = services.todos.open();
    expect(todo).toMatchObject({ text: "整理 讀書筆記", state: "open" });
    expect(added).toEqual({ id: todo!.id, text: "整理 讀書筆記", state: "open", createdAt: new Date(todo!.createdAt).toISOString(), url: "https://localhost/inbox/todos" });
  });

  it("refuses one with no words or too many, writing nothing", async () => {
    const { app, services } = setup();
    for (const text of ["", " \n ", "字".repeat(301)]) expect((await call(app, API_TOKEN, "add_todo", { text })).isError, text.slice(0, 5)).toBe(true);
    expect(services.todos.open()).toEqual([]);
    expect((await call(app, API_TOKEN, "add_todo", { text: "字".repeat(300) })).isError).toBe(false);
  });
});

describe("/mcp writing: the reading area", () => {
  it("creates folders and notes in them, by path", async () => {
    const { app, services } = setup();
    const top = (await call(app, API_TOKEN, "create_folder", { name: "讀書" })).value;
    expect(top).toMatchObject({ path: "讀書" });
    const sub = (await call(app, API_TOKEN, "create_folder", { name: "心理學", parent: "讀書" })).value;
    expect(sub).toMatchObject({ path: "讀書/心理學" });
    const note = (await call(app, API_TOKEN, "create_note", { title: "快思慢想", body: "# 重點\n\n系統一", folder: "讀書/心理學" })).value;
    expect(note).toMatchObject({ title: "快思慢想", folder: "讀書/心理學", version: 1, url: `https://localhost/read/${note.id}` });
    expect(services.reading.getArticle(note.id)).toMatchObject({ folderId: sub.id, body: "# 重點\n\n系統一" });
    const missing = await call(app, API_TOKEN, "create_note", { title: "x", body: "x", folder: "沒有這個" });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("找不到資料夾");
  });

  it("edits an article only from the version it was read at", async () => {
    const { app, services } = setup();
    const article = services.reading.createArticle({ title: "筆記", body: "第一版" });
    const read = (await call(app, API_TOKEN, "read_article", { article: article.id })).value;
    expect(read.version).toBe(1);
    services.reading.updateArticle(article.id, { base: 1, body: "網站上改的" });
    const stale = await call(app, API_TOKEN, "edit_article", { article: article.id, version: 1, body: "Claude 改的" });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain("第 2 版");
    expect(services.reading.getArticle(article.id)?.body).toBe("網站上改的");
    const edited = (await call(app, API_TOKEN, "edit_article", { article: article.id, version: 2, title: "新標題", body: "Claude 改的" })).value;
    expect(edited).toMatchObject({ title: "新標題", version: 3 });
    expect(services.reading.getArticle(article.id)).toMatchObject({ title: "新標題", body: "Claude 改的" });
    expect((await call(app, API_TOKEN, "edit_article", { article: article.id, version: 3 })).isError).toBe(true);
  });

  it("moves an article to a folder and back to 未分類", async () => {
    const { app, services } = setup();
    const folder = services.reading.createFolder("讀書");
    const article = services.reading.createArticle({ title: "筆記", body: "x" });
    expect((await call(app, API_TOKEN, "move_article", { article: article.id, folder: "讀書" })).value).toMatchObject({ folder: "讀書" });
    expect(services.reading.getArticle(article.id)?.folderId).toBe(folder.id);
    expect((await call(app, API_TOKEN, "move_article", { article: article.id, unfiled: true })).value).toMatchObject({ folder: null });
    expect(services.reading.getArticle(article.id)?.folderId).toBeUndefined();
    expect((await call(app, API_TOKEN, "move_article", { article: article.id })).isError).toBe(true);
  });

  it("saves a web page into the inbox, once, and into a folder of 文件 when given one", async () => {
    const { app, services } = setup();
    const saved = (await call(app, API_TOKEN, "save_url", { url: "https://example.com/post#top" })).value;
    expect(saved).toMatchObject({ title: "存下的網頁", folder: null, inbox: true, alreadySaved: false, url: `https://localhost/inbox/read/${saved.id}` });
    expect(services.reading.getInboxArticle(saved.id)).toBeDefined();
    expect(services.reading.listArticles()).toEqual([]);
    const again = (await call(app, API_TOKEN, "save_url", { url: "https://example.com/post" })).value;
    expect(again).toMatchObject({ id: saved.id, alreadySaved: true });
    const broken = await call(app, API_TOKEN, "save_url", { url: "https://broken.example/" });
    expect(broken.isError).toBe(true);
    const video = await call(app, API_TOKEN, "save_url", { url: "https://youtu.be/dQw4w9WgXcQ" });
    expect(video.isError).toBe(true);
    expect(video.text).toContain("YouTube");
    // the same address with a folder: kept there
    services.reading.createFolder("讀書");
    const kept = (await call(app, API_TOKEN, "save_url", { url: "https://example.com/post", folder: "讀書" })).value;
    expect(kept).toMatchObject({ id: saved.id, inbox: false, folder: "讀書", url: `https://localhost/read/${saved.id}` });
    expect(services.reading.listArticles().map((a) => a.id)).toEqual([saved.id]);
  });

  it("sends content of any format into the inbox, replacing what has the same key, then keeps it in 文件", async () => {
    const { app, services } = setup();
    const sent = (await call(app, API_TOKEN, "add_to_inbox", { title: "日報", body: "# 頭條", source: "每日新聞", key: "news:1" })).value;
    expect(sent).toMatchObject({ title: "日報", replaced: false, url: `https://localhost/inbox/read/${sent.id}` });
    const again = (await call(app, API_TOKEN, "add_to_inbox", { title: "日報", body: "# 新頭條", source: "每日新聞", key: "news:1" })).value;
    expect(again).toMatchObject({ id: sent.id, replaced: true });
    const page = (await call(app, API_TOKEN, "add_to_inbox", { body: "<title>HTML 報</title><p>x</p><script>y()</script>", format: "html" })).value;
    expect(services.reading.getInboxArticle(page.id)).toMatchObject({ title: "HTML 報", format: "html" });
    expect(services.reading.getInboxArticle(page.id)!.body).not.toContain("script");
    const listed = (await call(app, API_TOKEN, "list_inbox")).value as any[];
    expect(listed.find((i) => i.id === sent.id)).toMatchObject({ origin: "saved", feed: "每日新聞", article: { id: sent.id, translated: false } });
    const read = (await call(app, API_TOKEN, "read_article", { article: sent.id })).value;
    expect(read).toMatchObject({ inbox: true, body: "# 新頭條", url: `https://localhost/inbox/read/${sent.id}` });
    services.reading.createFolder("新聞");
    const kept = (await call(app, API_TOKEN, "keep_article", { id: sent.id, folder: "新聞" })).value;
    expect(kept).toMatchObject({ id: sent.id, inbox: false, folder: "新聞" });
    expect((await call(app, API_TOKEN, "read_article", { article: sent.id })).value.inbox).toBeUndefined();
    expect((await call(app, API_TOKEN, "keep_article", { id: "nope" })).isError).toBe(true);
  });

  it("saves or skips what is in the inbox", async () => {
    const { app, services } = setup();
    await services.feeds.subscribe("https://blog.example/feed");
    const items = services.feeds.inbox();
    const first = items.find((i) => i.title === "第一篇")!;
    const second = items.find((i) => i.title === "第二篇")!;
    const video = items.find((i) => i.title === "影片")!;
    // its full text fetched: still in the inbox; then kept in 未分類
    const fetched = (await call(app, API_TOKEN, "save_inbox_item", { id: first.id })).value;
    expect(fetched).toMatchObject({ title: "存下的網頁", inbox: true, alreadySaved: false });
    const saved = (await call(app, API_TOKEN, "keep_article", { id: first.id })).value;
    expect(saved).toMatchObject({ id: fetched.id, title: "存下的網頁", folder: null, inbox: false });
    expect((await call(app, API_TOKEN, "skip_inbox_item", { id: second.id })).value).toEqual({ skipped: true, id: second.id });
    expect((await call(app, API_TOKEN, "unskip_inbox_item", { id: second.id })).value).toEqual({ unskipped: true, id: second.id });
    expect((await call(app, API_TOKEN, "unskip_inbox_item", { id: second.id })).isError).toBe(true);
    expect((await call(app, API_TOKEN, "skip_inbox_item", { id: second.id })).value).toEqual({ skipped: true, id: second.id });
    const refused = await call(app, API_TOKEN, "save_inbox_item", { id: video.id });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("YouTube");
    expect(services.feeds.inbox().map((i) => i.title)).toEqual(["影片"]);
    expect(services.reading.listArticles().map((a) => a.title)).toEqual(["存下的網頁"]);
    expect((await call(app, API_TOKEN, "skip_inbox_item", { id: "nope" })).isError).toBe(true);
  });
});

describe("/mcp writing: whiteboards", () => {
  it("draws what it adds above the elements deleted from the whiteboard (an open canvas still holds them)", async () => {
    const { app, services } = setup();
    const space = services.spaces.create("白板");
    const gone = (await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [{ type: "sticky", text: "刪掉的", x: 0, y: 0 }] })).value.created[0].id;
    const goneIndex = (services.canvas.open(space.id)!.elements.find((e) => e.id === gone)!.data as { index: string }).index;
    services.canvas.save(space.id, { upserts: [], deletes: [gone] });
    const added = (await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [{ type: "sticky", text: "新的", x: 0, y: 0 }] })).value.created[0].id;
    const index = (services.canvas.open(space.id)!.elements.find((e) => e.id === added)!.data as { index: string }).index;
    expect(index > goneIndex).toBe(true);
  });

  it("creates a whiteboard and adds cards, a frame, an embed and arrows in one write", async () => {
    const { app, services } = setup();
    const space = (await call(app, API_TOKEN, "create_space", { name: "新白板" })).value;
    expect(space).toMatchObject({ name: "新白板", url: `https://localhost/s/${space.id}` });
    const existing = (await call(app, API_TOKEN, "add_to_space", { space: "新白板", items: [{ type: "sticky", text: "原本的", x: 0, y: 0 }] })).value;
    const old = existing.created[0].id;
    const added = (await call(app, API_TOKEN, "add_to_space", {
      space: space.id,
      items: [
        { type: "frame", ref: "f", name: "分類", x: 0, y: 400, width: 600, height: 300 },
        { type: "sticky", ref: "a", text: "在框裡", x: 20, y: 440, frame: "f", color: "#caffbf" },
        { type: "sticky", ref: "b", text: "第二張" },
        { type: "sticky", text: "第三張" },
        { type: "sticky", text: "第四張" },
        { type: "embed", ref: "v", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", title: "影片" },
        { type: "arrow", from: "a", to: "b" },
        { type: "arrow", from: old, to: "a" },
      ],
    })).value;
    expect(added.created.map((c: { kind: string }) => c.kind)).toEqual(["frame", "sticky", "sticky", "sticky", "sticky", "embed", "arrow", "arrow"]);
    const ids = Object.fromEntries(added.created.filter((c: { ref?: string }) => c.ref).map((c: { ref: string; id: string }) => [c.ref, c.id]));
    const { elements } = (await call(app, API_TOKEN, "read_space", { space: space.id })).value;
    const byId = new Map(elements.map((e: { id: string }) => [e.id, e]));
    expect(byId.get(ids.a)).toMatchObject({ kind: "sticky", text: "在框裡", frameId: ids.f, color: "#caffbf", version: expect.any(Number) });
    expect(byId.get(ids.b)).toMatchObject({ kind: "sticky", text: "第二張" });
    expect(byId.get(ids.b)).not.toHaveProperty("shape");
    // rectangle, ellipse and plain text cards are gone: nothing is written for one
    const refused = await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [{ type: "rectangle", text: "框卡" }] });
    expect(refused.value).toBeUndefined();
    expect((await call(app, API_TOKEN, "read_space", { space: space.id })).value.elements).toHaveLength(elements.length);
    expect(byId.get(ids.v)).toMatchObject({ kind: "embed", title: "影片" });
    const arrows = elements.filter((e: { kind: string }) => e.kind === "arrow");
    expect(arrows.map((a: { from: string; to: string }) => [a.from, a.to])).toEqual([[ids.a, ids.b], [old, ids.a]]);
    // placed without a position: to the right of what was there, not on top of it
    const auto = elements.filter((e: { text?: string }) => ["第二張", "第三張", "第四張"].includes(e.text ?? ""));
    for (const e of auto) expect(e.x).toBeGreaterThanOrEqual(600);
    const ys = auto.map((e: { y: number }) => e.y);
    expect(new Set(ys).size).toBe(3);
    expect(services.spaces.list().find((s) => s.id === space.id)).toBeTruthy();
  });

  it("refuses a batch it cannot take, writing none of it", async () => {
    const { app, services } = setup();
    const space = services.spaces.create("白板");
    for (const items of [
      [{ type: "sticky", text: "a", ref: "a" }, { type: "arrow", from: "a", to: "nothing" }],
      [{ type: "frame", ref: "f", name: "框", x: 0, y: 0, width: 100, height: 100 }, { type: "sticky", text: "沒位置", frame: "f" }],
      [{ type: "embed", url: "javascript:alert(1)" }],
    ]) {
      expect((await call(app, API_TOKEN, "add_to_space", { space: space.id, items })).isError).toBe(true);
    }
    expect(services.canvas.open(space.id)?.elements).toEqual([]);
    expect((await call(app, API_TOKEN, "add_to_space", { space: "沒有這個白板", items: [{ type: "sticky", text: "x" }] })).isError).toBe(true);
  });

  it("changes a card only from the version it was read at; its arrows follow it", async () => {
    const { app, services } = setup();
    const space = services.spaces.create("白板");
    const added = (await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [
      { type: "sticky", ref: "a", text: "第一版", x: 0, y: 0 }, { type: "sticky", ref: "b", text: "另一張", x: 400, y: 0 },
      { type: "arrow", from: "a", to: "b" },
    ] })).value;
    const [a] = added.created;
    const read = (await call(app, API_TOKEN, "read_space", { space: space.id })).value;
    const card = read.elements.find((e: { id: string }) => e.id === a.id);
    // someone changes it on the site meanwhile
    const stored = services.canvas.open(space.id)!.elements.find((e) => e.id === a.id)!;
    services.canvas.save(space.id, { upserts: [{ id: a.id, kind: "sticky", text: "網站上改的", data: stored.data }], deletes: [], base: { [a.id]: stored.version } });
    const stale = await call(app, API_TOKEN, "update_card", { space: space.id, id: a.id, version: card.version, text: "Claude 改的" });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain("被改過");
    expect(services.canvas.open(space.id)!.elements.find((e) => e.id === a.id)?.text).toBe("網站上改的");
    const fresh = services.canvas.open(space.id)!.elements.find((e) => e.id === a.id)!;
    const updated = (await call(app, API_TOKEN, "update_card", { space: space.id, id: a.id, version: fresh.version, text: "Claude 改的", x: -300, color: "#ffd6a5" })).value;
    expect(updated).toMatchObject({ id: a.id, version: expect.any(Number) });
    const after = (await call(app, API_TOKEN, "read_space", { space: space.id })).value.elements;
    expect(after.find((e: { id: string }) => e.id === a.id)).toMatchObject({ text: "Claude 改的", x: -300, color: "#ffd6a5", version: updated.version });
    const arrow = after.find((e: { kind: string }) => e.kind === "arrow");
    expect(arrow.x).toBeLessThan(0);
    expect((await call(app, API_TOKEN, "update_card", { space: space.id, id: arrow.id, version: arrow.version, text: "x" })).isError).toBe(true);
  });
});

describe("/mcp writing: review fixes", () => {
  it("moves a frame without text, its contents along with it", async () => {
    const { app } = setup();
    const space = (await call(app, API_TOKEN, "create_space", { name: "框" })).value;
    const added = (await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [
      { type: "frame", ref: "f", name: "框", x: 0, y: 0, width: 600, height: 400 },
      { type: "sticky", ref: "a", text: "裡面", x: 40, y: 40, frame: "f" },
    ] })).value;
    const [f, a] = added.created;
    const frame = (await call(app, API_TOKEN, "read_space", { space: space.id })).value.elements.find((e: { id: string }) => e.id === f.id);
    const moved = await call(app, API_TOKEN, "update_card", { space: space.id, id: f.id, version: frame.version, x: 1000, y: 500 });
    expect(moved.isError).toBe(false);
    const after = (await call(app, API_TOKEN, "read_space", { space: space.id })).value.elements;
    expect(after.find((e: { id: string }) => e.id === f.id)).toMatchObject({ x: 1000, y: 500 });
    expect(after.find((e: { id: string }) => e.id === a.id)).toMatchObject({ x: 1040, y: 540, text: "裡面", frameId: f.id });
  });

  it("keeps positions on the canvas and arrows between cards", async () => {
    const { app, services } = setup();
    const space = services.spaces.create("白板");
    expect((await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [{ type: "sticky", text: "遠", x: 1e300, y: 0 }] })).isError).toBe(true);
    const bad = await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [
      { type: "frame", ref: "f", name: "框", x: 0, y: 0, width: 300, height: 300 }, { type: "sticky", ref: "a", text: "a" },
      { type: "arrow", from: "a", to: "f" },
    ] });
    expect(bad.isError).toBe(true);
    expect((await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [{ type: "sticky", text: "x", color: "#12345" }] })).isError).toBe(true);
    expect(services.canvas.open(space.id)?.elements).toEqual([]);
  });

  it("asks which folder when two have the same path", async () => {
    const { app, services } = setup();
    services.reading.createFolder("同名");
    services.reading.createFolder("同名");
    const r = await call(app, API_TOKEN, "create_note", { title: "x", body: "x", folder: "同名" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("請改用 id");
  });
});

describe("/mcp writing: items of the library (素材庫)", () => {
  const box = (id: string, o: Record<string, unknown> = {}) => ({
    id, type: "rectangle", x: 0, y: 20, width: 100, height: 80, groupIds: ["g"], frameId: null, boundElements: null, isDeleted: false, ...o,
  });
  const library = [
    { id: "db", name: "資料庫", status: "unpublished", created: 1, elements: [
      box("r", { boundElements: [{ id: "t", type: "text" }] }),
      { id: "t", type: "text", x: 30, y: 50, width: 30, height: 20, text: "DB", originalText: "DB", containerId: "r", groupIds: ["g"], frameId: null, isDeleted: false },
      { id: "e", type: "ellipse", x: 0, y: 0, width: 100, height: 30, groupIds: ["g"], frameId: null, isDeleted: false },
    ] },
    { id: "fig", status: "published", created: 2, elements: [
      { id: "l1", type: "line", x: 0, y: 0, width: 0, height: 60, points: [[0, 0], [0, 60]], groupIds: [], frameId: null, isDeleted: false },
      { id: "l2", type: "line", x: -30, y: 20, width: 60, height: 0, points: [[0, 0], [60, 0]], groupIds: [], frameId: null, isDeleted: false },
    ] },
    { id: "shot", name: "截圖", status: "unpublished", created: 3, elements: [{ id: "i", type: "image", x: 0, y: 0, width: 10, height: 10, fileId: "f" }] },
  ];
  const ready = () => {
    const { app, services } = setup();
    services.library.save(library, 0);
    const space = services.spaces.create("架構圖");
    return { app, services, space };
  };

  it("places an item where asked, grouped as one, an arrow bound to it; again by id with new ids", async () => {
    const { app, services, space } = ready();
    const r = await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [
      { type: "library", ref: "db", item: "資料庫", x: 400, y: 100 },
      { type: "sticky", ref: "n", text: "服務", x: 0, y: 100 },
      { type: "arrow", from: "n", to: "db" },
      { type: "library", item: "db", x: 400, y: 400 },
    ] });
    expect(r.isError, r.text).toBe(false);
    const [first, , arrow, second] = r.value.created;
    expect(first).toMatchObject({ ref: "db", kind: "library", item: "db", ids: expect.any(Array) });
    expect(first.ids).toHaveLength(3);
    expect(second.ids.some((id: string) => first.ids.includes(id))).toBe(false);
    const read = (await call(app, API_TOKEN, "read_space", { space: space.id })).value;
    const byId = new Map(read.elements.map((e: { id: string }) => [e.id, e]));
    // the label bound in the box reads as the box's
    expect(byId.has(first.ids[1])).toBe(false);
    const placed = [first.ids[0], first.ids[2]].map((id: string) => byId.get(id)) as { x: number; y: number; group: string }[];
    expect(placed.map((e: { x: number }) => e.x)).toEqual([400, 400]);
    expect(placed.map((e: { y: number }) => e.y)).toEqual([120, 100]);
    expect(placed[0]).toMatchObject({ kind: "shape", shapeType: "rectangle", label: "DB" });
    expect(new Set(placed.map((e: { group: string }) => e.group)).size).toBe(1);
    expect(byId.get(arrow.id)).toMatchObject({ kind: "arrow", to: first.ids[0] });
    expect(services.canvas.open(space.id)!.elements).toHaveLength(3 + 1 + 1 + 3);
  });

  it("puts an item without a position to the right of what the space holds, all of it", async () => {
    const { app, space } = ready();
    await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [{ type: "sticky", text: "x", x: 0, y: 0, width: 200, height: 200 }] });
    const r = await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [{ type: "library", item: "fig" }] });
    expect(r.isError, r.text).toBe(false);
    const read = (await call(app, API_TOKEN, "read_space", { space: space.id })).value;
    const placed = read.elements.filter((e: { id: string }) => r.value.created[0].ids.includes(e.id));
    // the figure's left edge (the arms, 30 left of the body) lands just right of the sticky
    expect(Math.min(...placed.map((e: { x: number }) => e.x))).toBe(280);
    expect(placed.map((e: { x: number }) => e.x).sort()).toEqual([280, 310]);
  });

  it("refuses what it cannot place, writing nothing", async () => {
    const { app, services, space } = ready();
    const before = services.canvas.open(space.id)!.revision;
    for (const items of [
      [{ type: "library", item: "截圖", x: 0, y: 0 }],
      [{ type: "library", item: "沒有這個", x: 0, y: 0 }],
      [{ type: "sticky", ref: "n", text: "x", x: 0, y: 0 }, { type: "library", ref: "f", item: "fig", x: 300, y: 0 }, { type: "arrow", from: "n", to: "f" }],
    ]) {
      const r = await call(app, API_TOKEN, "add_to_space", { space: space.id, items });
      expect(r.isError).toBe(true);
    }
    expect(services.canvas.open(space.id)!.elements).toEqual([]);
    expect(services.canvas.open(space.id)!.revision).toBe(before);
  });
});

describe("/mcp writing: Excalidraw's own elements", () => {
  it("draws shapes with labels, text, a line, a drawing and a labelled arrow, read back by name", async () => {
    const { app, services } = setup();
    const space = services.spaces.create("白板");
    const added = (await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [
      { type: "shape", ref: "r", shape: "rectangle", x: 0, y: 0, width: 200, height: 100, label: "開始", fill: "blue" },
      { type: "shape", ref: "d", shape: "diamond", x: 400, y: 0, label: "判斷", stroke: "red" },
      { type: "shape", shape: "ellipse", x: 700, y: 0 },
      { type: "text", text: "注意", x: 0, y: 200, color: "red", fontSize: 28 },
      { type: "line", points: [[0, 300], [100, 350], [200, 300]], arrowhead: "end", stroke: "green" },
      { type: "draw", points: [[0, 400], [10, 410], [20, 405]] },
      { type: "arrow", from: "r", to: "d", label: "是", stroke: "gray" },
    ] })).value;
    expect(added.created.map((c: { kind: string }) => c.kind)).toEqual(["shape", "shape", "shape", "text", "line", "draw", "arrow"]);
    const ids = added.created.map((c: { id: string }) => c.id);
    const { elements } = (await call(app, API_TOKEN, "read_space", { space: space.id })).value;
    const byId = new Map(elements.map((e: { id: string }) => [e.id, e]));
    // a label is its shape's, not an element of its own
    expect(elements).toHaveLength(7);
    expect(byId.get(ids[0])).toMatchObject({ kind: "shape", shapeType: "rectangle", label: "開始", fill: "blue", stroke: "black", x: 0, y: 0, width: 200 });
    expect(byId.get(ids[1])).toMatchObject({ shapeType: "diamond", label: "判斷", stroke: "red" });
    expect(byId.get(ids[2])).toMatchObject({ shapeType: "ellipse", width: 160, height: 100 });
    expect(byId.get(ids[3])).toMatchObject({ shapeType: "text", text: "注意", stroke: "red" });
    expect(byId.get(ids[4])).toMatchObject({ kind: "arrow", from: null, to: null, arrowhead: "end", points: [[0, 300], [100, 350], [200, 300]], stroke: "green" });
    expect(byId.get(ids[5])).toMatchObject({ shapeType: "freedraw" });
    expect(byId.get(ids[6])).toMatchObject({ kind: "arrow", from: ids[0], to: ids[1], label: "是", stroke: "gray" });
    // stored as the canvas stores it: the label bound both ways
    const stored = services.canvas.open(space.id)!.elements;
    const label = stored.find((e) => (e.data as { containerId?: string }).containerId === ids[0])!;
    expect(label).toMatchObject({ kind: "shape", text: "開始" });
    expect((stored.find((e) => e.id === ids[0])!.data as { boundElements: unknown[] }).boundElements).toContainEqual({ id: label.id, type: "text" });
  });

  it("places a shape without a position beside the space, its label with it", async () => {
    const { app, services } = setup();
    const space = services.spaces.create("白板");
    await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [{ type: "sticky", text: "原本", x: 0, y: 0 }] });
    const added = (await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [{ type: "shape", shape: "rectangle", label: "旁邊" }] })).value;
    const stored = services.canvas.open(space.id)!.elements;
    const box = stored.find((e) => e.id === added.created[0].id)!.data as { x: number; y: number; width: number; height: number };
    const label = stored.find((e) => (e.data as { containerId?: string }).containerId === added.created[0].id)!.data as { x: number; y: number; width: number; height: number };
    expect(box.x).toBe(280);
    expect(label.x + label.width / 2).toBeCloseTo(box.x + box.width / 2);
    expect(label.y + label.height / 2).toBeCloseTo(box.y + box.height / 2);
  });

  it("refuses colours, lines and arrow ends it cannot draw, writing nothing", async () => {
    const { app, services } = setup();
    const space = services.spaces.create("白板");
    for (const items of [
      [{ type: "shape", shape: "rectangle", stroke: "teal" }],
      [{ type: "line", points: [[0, 0]] }],
      [{ type: "line", ref: "l", points: [[0, 0], [1, 1]] }, { type: "shape", ref: "s", shape: "rectangle", x: 0, y: 0 }, { type: "arrow", from: "l", to: "s" }],
      [{ type: "text", text: "x".repeat(5001), x: 0, y: 0 }],
      [{ type: "image", image: "nope" }],
    ]) {
      expect((await call(app, API_TOKEN, "add_to_space", { space: space.id, items })).isError, JSON.stringify(items)).toBe(true);
    }
    expect(services.canvas.open(space.id)?.elements).toEqual([]);
  });

  it("changes a shape's label and free text's words", async () => {
    const { app, services } = setup();
    const space = services.spaces.create("白板");
    const added = (await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [
      { type: "shape", shape: "rectangle", x: 0, y: 0, label: "舊的" }, { type: "text", text: "舊字", x: 0, y: 200 },
    ] })).value;
    const [box, text] = added.created.map((c: { id: string }) => c.id);
    const read = async () => new Map((await call(app, API_TOKEN, "read_space", { space: space.id })).value.elements.map((e: { id: string }) => [e.id, e])) as Map<string, any>;
    let els = await read();
    expect((await call(app, API_TOKEN, "update_card", { space: space.id, id: box, version: els.get(box).version, label: "新的", x: 300 })).isError).toBe(false);
    expect((await call(app, API_TOKEN, "update_card", { space: space.id, id: text, version: els.get(text).version, text: "新字" })).isError).toBe(false);
    els = await read();
    expect(els.get(box)).toMatchObject({ label: "新的", x: 300 });
    expect(els.get(text)).toMatchObject({ text: "新字" });
    const label = services.canvas.open(space.id)!.elements.find((e) => (e.data as { containerId?: string }).containerId === box)!.data as { x: number; width: number };
    expect(label.x + label.width / 2).toBeCloseTo(380);
    expect((await call(app, API_TOKEN, "update_card", { space: space.id, id: text, version: els.get(text).version, label: "x" })).isError).toBe(true);
  });
});

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60" viewBox="0 0 120 60"><rect width="120" height="60" fill="#a0c4ff"/></svg>`;

describe("/mcp writing: images", () => {
  it("uploads an SVG and base64 image, for a whiteboard and an article", async () => {
    const { app, services, files } = setup();
    const svg = (await call(app, API_TOKEN, "upload_image", { svg: SVG, title: "藍色方塊" })).value;
    expect(svg).toMatchObject({ id: expect.any(String), width: 120, height: 60, markdown: `![藍色方塊](/api/files/${svg.id}/display)` });
    expect(files.meta(svg.id)).toBeDefined();
    const png = await (await import("sharp")).default({ create: { width: 40, height: 30, channels: 3, background: "#ff0000" } }).png().toBuffer();
    const data = (await call(app, API_TOKEN, "upload_image", { data: png.toString("base64"), mediaType: "image/png" })).value;
    expect(data).toMatchObject({ width: 40, height: 30, markdown: `![](/api/files/${data.id}/display)` });

    const space = services.spaces.create("白板");
    const placed = (await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [{ type: "image", image: svg.id, title: "藍色方塊", x: 0, y: 0 }] })).value;
    expect((await call(app, API_TOKEN, "read_space", { space: space.id })).value.elements[0])
      .toMatchObject({ kind: "image", id: placed.created[0].id, fileId: svg.id, title: "藍色方塊", width: 800, height: 400 });
    const note = (await call(app, API_TOKEN, "create_note", { title: "有圖", body: `看圖\n\n${svg.markdown}` })).value;
    expect(services.reading.getArticle(note.id)?.body).toContain(`/api/files/${svg.id}/display`);
  });

  it("refuses what is not an image, or more than one source, adding no file", async () => {
    const { app, db } = setup();
    const count = () => (db.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n;
    for (const args of [
      { svg: "<not svg" }, { data: Buffer.from("hello").toString("base64"), mediaType: "image/png" }, {},
      { svg: SVG, data: "AAAA", mediaType: "image/png" }, { svg: "x".repeat(200 * 1024 + 1) },
    ]) {
      expect((await call(app, API_TOKEN, "upload_image", args)).isError, JSON.stringify(args).slice(0, 80)).toBe(true);
    }
    expect(count()).toBe(0);
  });

  it("refuses a read-only connection, and one past the account's quota", async () => {
    const { app, db } = makeApp({ apiToken: API_TOKEN, quota: { limit: () => 10, used: () => 0 } });
    const count = () => (db.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n;
    const over = await call(app, API_TOKEN, "upload_image", { svg: SVG });
    expect(over.isError).toBe(true);
    expect(over.text).toContain("空間");
    const { tokens } = await connect(app);
    const readOnly = await call(app, tokens.access_token, "upload_image", { svg: SVG });
    expect(readOnly.text).toContain("只能讀");
    expect(count()).toBe(0);
  });

  it("fetches an image by its address, and never from the server's own network unless allowed", async () => {
    const { createServer } = await import("node:http");
    const png = await (await import("sharp")).default({ create: { width: 20, height: 10, channels: 3, background: "#00ff00" } }).png().toBuffer();
    const site = createServer((req, res) => {
      if (req.url === "/a.png") { res.writeHead(200, { "content-type": "image/png" }); res.end(png); }
      else { res.writeHead(200, { "content-type": "text/html" }); res.end("<p>page</p>"); }
    });
    await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
    const port = (site.address() as { port: number }).port;
    try {
      const blocked = await call(setup().app, API_TOKEN, "upload_image", { url: `http://127.0.0.1:${port}/a.png` });
      expect(blocked.isError).toBe(true);
      expect(blocked.text).toContain("內部網路");
      const { app } = makeApp({ apiToken: API_TOKEN, importAllowPrivate: true });
      expect((await call(app, API_TOKEN, "upload_image", { url: `http://127.0.0.1:${port}/a.png` })).value).toMatchObject({ width: 20, height: 10 });
      expect((await call(app, API_TOKEN, "upload_image", { url: `http://127.0.0.1:${port}/page` })).isError).toBe(true);
    } finally {
      site.close();
    }
  });
});

const PAGE = "<!doctype html><title>每月支出</title><svg></svg><script type=module>1</script>";

describe("/mcp writing: 互動頁", () => {
  it("uploads a page and puts it on a space and in an article", async () => {
    const { app, services } = setup();
    const page = (await call(app, API_TOKEN, "upload_page", { html: PAGE })).value;
    expect(page).toMatchObject({ id: expect.any(String), title: "每月支出", bytes: Buffer.byteLength(PAGE), markdown: `![每月支出](/api/pages/${page.id})` });
    const named = (await call(app, API_TOKEN, "upload_page", { html: `${PAGE} `, title: "支出圖" })).value;
    expect([named.title, named.existing, page.existing]).toEqual(["支出圖", false, false]);
    const again = (await call(app, API_TOKEN, "upload_page", { html: PAGE, title: "別的" })).value;
    expect([again.id, again.title, again.existing]).toEqual([page.id, "每月支出", true]);

    const space = services.spaces.create("白板");
    const placed = (await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [
      { type: "page", page: page.id, x: 0, y: 0 },
      { type: "page", page: named.id, title: "改名", x: 700, y: 0, width: 300, height: 200 },
    ] })).value;
    const read = (await call(app, API_TOKEN, "read_space", { space: space.id })).value.elements;
    expect(read).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "page", id: placed.created[0].id, page: page.id, title: "每月支出", width: 640, height: 420 }),
      expect.objectContaining({ kind: "page", id: placed.created[1].id, page: named.id, title: "改名", width: 300, height: 200 }),
    ]));
    const note = (await call(app, API_TOKEN, "create_note", { title: "有圖", body: `看圖\n\n${page.markdown}` })).value;
    expect(services.reading.getArticle(note.id)?.body).toContain(`/api/pages/${page.id}`);
  });

  it("refuses what is not a page, a page that is not there, and one past the quota, adding nothing", async () => {
    const { app, services, db } = setup();
    const count = () => (db.prepare("SELECT COUNT(*) AS n FROM html_pages").get() as { n: number }).n;
    const text = await call(app, API_TOKEN, "upload_page", { html: "just text" });
    expect([text.isError, text.text.includes("HTML")]).toEqual([true, true]);
    const space = services.spaces.create("白板");
    const missing = await call(app, API_TOKEN, "add_to_space", { space: space.id, items: [
      { type: "sticky", text: "先放的" }, { type: "page", page: "00000000-0000-4000-8000-000000000000" },
    ] });
    expect([missing.isError, missing.text.includes("找不到互動頁")]).toEqual([true, true]);
    expect(services.canvas.open(space.id)?.elements).toEqual([]);
    const full = makeApp({ apiToken: API_TOKEN, quota: { limit: () => 10, used: () => 0 } });
    const over = await call(full.app, API_TOKEN, "upload_page", { html: PAGE });
    expect([over.isError, over.text.includes("空間")]).toEqual([true, true]);
    expect(count()).toBe(0);
  });
});
