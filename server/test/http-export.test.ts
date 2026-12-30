import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { buildArrow, buildArticleCard, buildCard, buildEmbed, buildImage, buildMindNode, buildPageCard } from "@think/shared";
import { makePdf } from "../../web/e2e/book-fixtures";
import { login, makeApp } from "./helpers";
import type { FeedReader } from "../src/application/feed-reader";

const TOKEN = "t".repeat(40);
const feedReader: FeedReader = {
  async discover(url) { return { url, feed: { title: "部落格", siteUrl: "https://blog.example/", items: [{ guid: "1", url: "https://blog.example/1", title: "第一篇", summary: "摘要" }] } }; },
  async fetch() { return { status: "unchanged" }; },
  async readTranscript() { return ""; },
  async parseOpml() { return []; },
};

/** every file in the zip, its path and its text */
const UNZIP = `
import sys, zipfile, json
z = zipfile.ZipFile(sys.argv[1])
print(json.dumps({i.filename: z.read(i).decode("utf-8", "replace") for i in z.infolist()}, ensure_ascii=False))
`;
/** every file in the zip, its path and its bytes (base64) */
const UNZIP_BYTES = `
import sys, zipfile, json, base64
z = zipfile.ZipFile(sys.argv[1])
print(json.dumps({i.filename: base64.b64encode(z.read(i)).decode() for i in z.infolist()}, ensure_ascii=False))
`;
async function unzipBytes(res: Response): Promise<Record<string, Buffer>> {
  const file = join(mkdtempSync(join(tmpdir(), "export-")), "x.zip");
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  const read = JSON.parse(execFileSync("python3", ["-I", "-c", UNZIP_BYTES, file], { maxBuffer: 1 << 28 }).toString()) as Record<string, string>;
  return Object.fromEntries(Object.entries(read).map(([k, v]) => [k, Buffer.from(v, "base64")]));
}
async function unzip(res: Response): Promise<Record<string, string>> {
  const file = join(mkdtempSync(join(tmpdir(), "export-")), "x.zip");
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return JSON.parse(execFileSync("python3", ["-I", "-c", UNZIP, file], { maxBuffer: 1 << 28 }).toString());
}

describe("exporting everything", () => {
  it("answers visitors and API tokens the same 401, and only a signed-in browser gets the zip", async () => {
    const { app } = makeApp({ apiToken: TOKEN });
    const visitor = await app.request("/api/export");
    expect(visitor.status).toBe(401);
    expect(await visitor.text()).toBe(JSON.stringify({ error: "unauthorized" }));
    const token = await app.request("/api/export", { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(token.status).toBe(401);
    expect(await token.text()).toBe(JSON.stringify({ error: "unauthorized" }));
    expect((await app.request("/api/export/status")).status).toBe(401);
  });

  it("packs nothing for a HEAD, and refuses an export set off from another site", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const head = await app.request("/api/export", { method: "HEAD", headers: { cookie } });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe("application/zip");
    expect(await (await app.request("/api/export/status", { headers: { cookie } })).json()).toEqual({ busy: false });
    const cross = await app.request("/api/export", { headers: { cookie, "sec-fetch-site": "same-site" } });
    expect(cross.status).toBe(403);
    expect(await cross.json()).toEqual({ error: "bad_origin" });
    expect((await app.request("/api/export", { headers: { cookie, "sec-fetch-site": "same-origin" } })).status).toBe(200);
  });

  it("has 待辦, done and dropped ones too, as a list other tools tick", async () => {
    const { app, db, services } = makeApp();
    const cookie = await login(app);
    const files = async () => {
      const all = await unzip(await app.request("/api/export", { headers: { cookie } }));
      return Object.fromEntries(Object.entries(all).map(([k, v]) => [k.slice(k.indexOf("/") + 1), v]));
    };
    expect(await files()).not.toHaveProperty("待辦.md");
    services.todos.add("讀 [第三章]");
    const done = services.todos.add("畫一張圖");
    services.todos.change(done.id, 1, { state: "done", result: "三個框就夠" });
    const dropped = services.todos.add("比較兩本書");
    services.todos.change(dropped.id, 1, { state: "dropped" });
    const out = await files();
    expect(out["待辦.md"]).toBe("# 待辦\n\n## 要做的\n\n- [ ] 讀 \\[第三章\\]\n\n## 做完了\n\n- [x] 畫一張圖\n  - 三個框就夠\n\n## 不做了\n\n- 比較兩本書\n");
    expect(JSON.parse(out["data.json"]!).todos.map((t: { text: string; state: string }) => [t.text, t.state]))
      .toEqual([["讀 [第三章]", "open"], ["畫一張圖", "done"], ["比較兩本書", "dropped"]]);
    // the conversation one is worked on in stays out, as every other does
    db.prepare("INSERT INTO agent_threads (id, scope, scope_id, title, created_at, updated_at) VALUES ('t', 'ask', 'ask', '', 1, 1)").run();
    services.todos.workOn(done.id, "t");
    expect(services.todos.ofThread("t")).toMatchObject({ threadId: "t" });
    expect((await files())["data.json"]).not.toContain("threadId");
  });

  it("lets go of an export whose download was cancelled", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    // more than the stream holds before it waits for the browser
    const noise = () => Array.from({ length: 60_000 }, () => Math.random().toString(36).slice(2)).join(" ");
    for (const title of ["長文一", "長文二", "長文三"]) services.reading.createArticle({ title, body: noise() });
    const res = await app.request("/api/export", { headers: { cookie } });
    const reader = res.body!.getReader();
    await reader.read();
    await new Promise((r) => setTimeout(r, 50));
    expect(services.exports.busy()).toBe(true);
    await reader.cancel();
    for (let i = 0; i < 50 && services.exports.busy(); i++) await new Promise((r) => setTimeout(r, 20));
    expect(services.exports.busy()).toBe(false);
  });

  it("downloads a zip of articles, spaces, highlights, books and subscriptions, without what was deleted", async () => {
    const { app, services, clock } = makeApp({ feedReader });
    clock.t = Date.UTC(2026, 10, 18, 2);
    const cookie = await login(app);
    const folder = services.reading.createFolder("讀書");
    const sub = services.reading.createFolder("心理學", folder.id);
    const other = services.reading.createArticle({ title: "另一篇", body: "二" });
    const note = services.reading.createArticle({ title: "筆記 / 一", body: `見 [[${other.id}|另一篇]]\n\n{{red|紅字}}\n\n=={yellow}{{blue|底色}}==`, folderId: sub.id });
    const gone = services.reading.createArticle({ title: "刪掉的文章", body: "x" });
    services.reading.deleteArticle(gone.id);
    const space = services.spaces.create("我的白板");
    const a = buildCard({ kind: "sticky", text: "便利貼的字", x: 0, y: 0, index: "a0" });
    const b = buildEmbed({ url: "https://example.com/page", title: "例子", x: 400, y: 0, index: "a1" });
    const { arrow, from, to } = buildArrow({ from: a, to: b, index: "a2" });
    const articleCard = buildArticleCard({ articleId: note.id, x: 0, y: 400, index: "a3" });
    services.canvas.save(space.id, { upserts: [from, to, arrow, articleCard], deletes: [] });
    const deletedSpace = services.spaces.create("刪掉的白板");
    services.spaces.delete(deletedSpace.id);
    services.highlights.create({ quote: "畫的一段", doc: { kind: "article", id: note.id }, locator: { kind: "article", start: 0, prefix: "", suffix: "" }, where: "" });
    services.highlights.create({ quote: "手打的", source: "某本書 p.3" });
    services.listedBooks.create({ title: "原子習慣", author: "James Clear", category: "習慣" });
    const group = services.feedGroups.create("技術");
    const { feed } = await services.feeds.subscribe("https://blog.example/feed");
    services.feeds.update(feed.id, { groupId: group.id });

    const status = await app.request("/api/export/status", { headers: { cookie } });
    expect(await status.json()).toEqual({ busy: false });
    const res = await app.request("/api/export", { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="think-space-2026-11-18.zip"`);
    const zip = await unzip(res);
    const names = Object.keys(zip);
    const root = "think-space-2026-11-18/";
    expect(names.every((n) => n.startsWith(root))).toBe(true);
    const at = (p: string) => zip[root + p];

    expect(at("README.md")).toContain("# Think Space 匯出的資料");
    const noteText = at("文章/讀書/心理學/筆記 一.md");
    expect(noteText).toContain('title: "筆記 / 一"');
    expect(noteText).toContain("見 [另一篇](../../未分類/另一篇.md)");
    expect(noteText).toContain("紅字");
    expect(noteText).not.toContain("{{red");
    // a background as other markdown apps' ==highlight==
    expect(noteText).toContain("==底色==");
    expect(at("文章/未分類/另一篇.md")).toContain("二");
    expect(names.some((n) => n.includes("刪掉的"))).toBe(false);

    const board = JSON.parse(at("白板/我的白板.excalidraw")!);
    expect(board.type).toBe("excalidraw");
    expect(board.elements.find((e: any) => e.id === `${a.id}-text`).text).toBe("便利貼的字");
    expect(board.elements.find((e: any) => e.id === b.id).link).toBe("https://example.com/page");
    expect(board.elements.find((e: any) => e.id === arrow.id).startBinding.elementId).toBe(a.id);
    expect(board.elements.find((e: any) => e.id === `${articleCard.id}-text`).text).toBe("文章：筆記 / 一");
    expect(board.elements.find((e: any) => e.id === articleCard.id).link).toBe("../文章/讀書/心理學/筆記%20一.md");

    expect(at("畫線/筆記 一.md")).toContain("> 畫的一段");
    expect(at("畫線/手動畫線.md")).toContain("> 手打的");
    const books = JSON.parse(at("書/books.json")!);
    expect(books).toEqual([expect.objectContaining({ title: "原子習慣", author: "James Clear", category: "習慣" })]);
    expect(at("訂閱/feeds.opml")).toContain('xmlUrl="https://blog.example/feed"');
    expect(at("素材庫/library.excalidrawlib")).toContain('"type":"excalidrawlib"');

    const data = JSON.parse(at("data.json")!);
    expect(data.articles.map((x: any) => x.title).sort()).toEqual(["另一篇", "筆記 / 一"]);
    expect(data.spaces.map((x: any) => x.name)).toEqual(["我的白板"]);
    expect(data.elements.map((x: any) => x.id).sort()).toEqual([a.id, b.id, arrow.id, articleCard.id].sort());
    expect(data.highlights).toHaveLength(2);
    expect(data.feeds).toHaveLength(1);
    expect(data.inbox).toHaveLength(1);
    expect(JSON.stringify(data)).not.toMatch(/password|token|apiKey/i);
  });

  it("writes a mind map as markdown: a Mermaid mindmap and an outline, and links to it from articles", async () => {
    const { app, services, clock } = makeApp();
    clock.t = Date.UTC(2026, 11, 1, 2);
    const cookie = await login(app);
    const article = services.reading.createArticle({ title: "原子習慣", body: "書" });
    const map = services.spaces.create("讀書計畫", "mindmap");
    const root = services.canvas.open(map.id)!.elements[0]!;
    const child = buildMindNode({ text: `讀 [[${article.id}|原子習慣]]`, parent: root.id, order: "a1" });
    services.canvas.save(map.id, { upserts: [child], deletes: [] });
    services.reading.createArticle({ title: "提到圖", body: `見 [[${map.id}|讀書計畫]]` });
    const zip = await unzip(await app.request("/api/export", { headers: { cookie } }));
    const at = (p: string) => zip[`think-space-2026-12-01/${p}`];
    const md = at("白板/讀書計畫.md")!;
    expect(md).toContain("```mermaid\nmindmap\n  root(\"讀書計畫\")\n    n1[\"讀 原子習慣\"]\n```");
    expect(md).toContain("- 讀書計畫\n  - 讀 [原子習慣](../文章/未分類/原子習慣.md)\n");
    expect(at("白板/讀書計畫.excalidraw")).toBeUndefined();
    expect(at("文章/未分類/提到圖.md")).toContain("見 [讀書計畫](../../白板/讀書計畫.md)");
    const data = JSON.parse(at("data.json")!);
    expect(data.spaces[0]).toMatchObject({ name: "讀書計畫", kind: "mindmap" });
    expect(data.elements.map((e: any) => e.kind)).toEqual(["node", "node"]);
  });

  it("puts the images, videos, e-books and covers in, pointing articles and spaces at them, and names those it could not read", async () => {
    const { app, services, clock } = makeApp();
    clock.t = Date.UTC(2026, 10, 18, 2);
    const cookie = await login(app);
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#c84" } }).png().toBuffer();
    const image = await (await app.request("/api/files", { method: "POST", headers: { "content-type": "image/png", cookie }, body: png })).json() as { id: string };
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(1000, 7)]);
    const video = await (await app.request("/api/videos", { method: "POST", headers: { "content-type": "video/mp4", cookie }, body: mp4 })).json() as { id: string };
    const html = "<!doctype html><title>引擎</title><script type=module>1</script>";
    const page = await (await app.request("/api/pages", { method: "POST", headers: { "content-type": "text/html", cookie }, body: html })).json() as { id: string };
    const listed = services.listedBooks.create({ title: "認知偏誤" });
    const form = new FormData();
    form.set("listedBookId", listed.id);
    form.set("file", new Blob([new Uint8Array(makePdf({ pages: 2, title: "認知偏誤" }))]), "book.pdf");
    form.set("title", "認知偏誤");
    form.set("cover", new Blob([new Uint8Array(png)], { type: "image/png" }), "cover.png");
    const uploaded = await app.request("/api/books", { method: "POST", body: form, headers: { cookie } });
    expect(uploaded.status).toBe(201);
    const missing = "M".repeat(22);
    services.reading.createArticle({ title: "有圖", body: `![圖](/api/files/${image.id}/display)\n\n![片](/api/videos/${video.id})\n\n![引擎](/api/pages/${page.id})\n\n![沒了](/api/files/${missing}/display)` });
    const space = services.spaces.create("有圖的白板");
    services.canvas.save(space.id, { upserts: [buildImage({ fileId: image.id, title: "圖", x: 0, y: 0, width: 40, height: 30, index: "a0" })], deletes: [] });
    const onlyOnSpace = await (await app.request("/api/pages?title=" + encodeURIComponent("只在白板"), { method: "POST", headers: { "content-type": "text/html", cookie }, body: "<p>白板上的</p>" })).json() as { id: string };
    const pageCard = buildPageCard({ pageId: onlyOnSpace.id, title: "白板上的", x: 100, y: 0, index: "a1" });
    services.canvas.save(space.id, { upserts: [pageCard], deletes: [] });

    const zip = await unzipBytes(await app.request("/api/export", { headers: { cookie } }));
    const at = (p: string) => zip[`think-space-2026-11-18/${p}`];
    const shown = (await app.request(`/api/files/${image.id}/display`, { headers: { cookie } }));
    const webp = Buffer.from(await shown.arrayBuffer());
    expect(at(`檔案/${image.id}.webp`)).toEqual(webp);
    expect(at(`檔案/${video.id}.mp4`)).toEqual(mp4);
    expect(at("書/認知偏誤.pdf")!.subarray(0, 5).toString()).toBe("%PDF-");
    const article = at("文章/未分類/有圖.md")!.toString();
    expect(article).toContain(`![圖](../../檔案/${image.id}.webp)`);
    expect(article).toContain(`![片](../../檔案/${video.id}.mp4)`);
    expect(article).toContain("[引擎](../../互動頁/引擎.html)");
    expect(at("互動頁/引擎.html")!.toString()).toBe(html);
    expect(JSON.parse(at("data.json")!.toString()).htmlPages).toEqual([{ id: page.id, title: "引擎", bytes: Buffer.byteLength(html) }, { id: onlyOnSpace.id, title: "只在白板", bytes: Buffer.byteLength("<p>白板上的</p>") }]);
    const board = JSON.parse(at("白板/有圖的白板.excalidraw")!.toString());
    expect(at("互動頁/只在白板.html")!.toString()).toBe("<p>白板上的</p>");
    expect(board.elements.find((e: any) => e.id === pageCard.id).link).toBe("../互動頁/只在白板.html");
    expect(board.files[image.id].dataURL).toBe(`data:image/webp;base64,${webp.toString("base64")}`);
    const books = JSON.parse(at("書/books.json")!.toString());
    expect(books[0].ebook.file).toBe("書/認知偏誤.pdf");
    expect(at(books[0].cover)).toBeDefined();
    expect(at("README.md")!.toString()).toContain(`## 沒有匯出的檔案\n\n- 檔案/${missing}.webp`);
  });
});
