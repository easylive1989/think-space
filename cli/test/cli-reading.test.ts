import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { startTestServer, think } from "./helpers";

let url: string;
let stop: () => Promise<void>;
let site: Server;
let siteUrl = "";
const longText = Array.from({ length: 6 }, (_, i) => `<p>第 ${i + 1} 段：這篇網頁文章的內容夠長，可以被當成正文擷取下來存進閱讀區。</p>`).join("");
const files = mkdtempSync(join(tmpdir(), "think-cli-reading-"));
const file = (name: string, content: string) => { const p = join(files, name); writeFileSync(p, content); return p; };

beforeAll(async () => {
  const s = await startTestServer();
  url = s.url;
  site = createServer((req, res) => {
    if (req.url?.startsWith("/rss")) {
      res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
      return res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>測試站</title><link>${siteUrl}/</link>
        <item><title>第一篇</title><link>${siteUrl}/post?from=rss</link><guid>a</guid><description>第一篇的摘要</description></item>
        <item><title>第二篇</title><link>${siteUrl}/other</link><guid>b</guid></item>
      </channel></rss>`);
    }
    if (req.url?.startsWith("/post")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(`<html><head><title>網頁文章</title></head><body><article><h1>網頁文章</h1>${longText}</article></body></html>`);
    }
    res.writeHead(404);
    res.end();
  });
  site.listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  stop = async () => { await s.server.shutdown(); await new Promise((r) => site.close(r)); };
});
afterAll(async () => { await stop(); });

const ok = async (args: string[], opts: { stdin?: string } = {}) => {
  const r = await think(url, args, opts);
  expect(r.code, `${args.join(" ")}: ${r.stderr}`).toBe(0);
  return r.json;
};

describe("think: folders and articles", () => {
  it("builds a folder tree and refers to folders by path", async () => {
    const top = (await ok(["folder", "create", "讀書"])).folder;
    const child = (await ok(["folder", "create", "心理學", "--parent", "讀書"])).folder;
    expect(child.parentId).toBe(top.id);
    await ok(["folder", "create", "工作"]);
    const list = await ok(["folders"]);
    expect(list.map((f: any) => f.path)).toEqual(expect.arrayContaining(["讀書", "讀書/心理學", "工作"]));
    await ok(["folder", "rename", "讀書/心理學", "認知心理學"]);
    await ok(["folder", "move", "讀書/認知心理學", "工作"]);
    expect((await ok(["folders"])).find((f: any) => f.id === child.id).path).toBe("工作/認知心理學");
    await ok(["folder", "move", child.id, "--root"]);
    expect((await ok(["folders"])).find((f: any) => f.id === child.id).path).toBe("認知心理學");
    const loop = await think(url, ["folder", "move", "讀書", "讀書"]);
    expect(loop.code).not.toBe(0);
    expect(loop.stderr).toContain("不能把資料夾移到它自己");
    const missing = await think(url, ["folder", "rename", "沒有這個", "x"]);
    expect(missing.stderr).toContain("找不到資料夾");
  });

  it("writes, reads, moves and deletes notes, and refuses a stale update", async () => {
    await ok(["folder", "create", "筆記區"]);
    const created = await ok(["article", "create", "快思慢想", "--folder", "筆記區", "--file", file("n.md", "# 重點\n系統一 [[abc|某卡]]")]);
    expect(created.article).toMatchObject({ title: "快思慢想", version: 1 });
    expect(created.url).toBe(`${url}/read/${created.article.id}`);
    const id = created.article.id;

    const read = await ok(["article", "read", id]);
    expect(read).toMatchObject({ article: { id, title: "快思慢想", body: "# 重點\n系統一 [[abc|某卡]]", version: 1 }, folder: "筆記區", mentions: ["abc"] });
    expect((await ok(["articles", "--folder", "筆記區"])).map((a: any) => a.id)).toEqual([id]);

    const updated = await ok(["article", "update", id, "--base", "1", "--stdin"], { stdin: "新內容" });
    expect(updated.article).toMatchObject({ body: "新內容", version: 2 });
    const stale = await think(url, ["article", "update", id, "--base", "1", "--text", "舊的"]);
    expect(stale.code).toBe(3);
    expect(stale.json).toEqual({ error: "conflict", version: 2 });
    expect(stale.stderr).toContain("think article read");
    const noBase = await think(url, ["article", "update", id, "--text", "沒帶版本"]);
    expect(noBase.code).not.toBe(0);
    expect(noBase.stderr).toContain("--base");

    const withAudio = await ok(["article", "update", id, "--audio", "https://cdn.example/a.mp3"]);
    expect(withAudio.article).toMatchObject({ audioUrl: "https://cdn.example/a.mp3", version: updated.article.version });
    const noAudio = await ok(["article", "update", id, "--no-audio"]);
    expect(noAudio.article.audioUrl).toBeUndefined();
    const both = await think(url, ["article", "update", id, "--audio", "https://cdn.example/a.mp3", "--no-audio"]);
    expect(both.code).not.toBe(0);
    const badAudio = await think(url, ["article", "update", id, "--audio", "ftp://cdn.example/a.mp3"]);
    expect(badAudio.code).not.toBe(0);

    const withSource = await ok(["article", "update", id, "--source", "https://example.com/moved#top"]);
    expect(withSource.article).toMatchObject({ sourceUrl: "https://example.com/moved", version: updated.article.version });
    const other = await ok(["article", "create", "另一篇", "--text", "y"]);
    const taken = await think(url, ["article", "update", other.article.id, "--source", "https://example.com/moved"]);
    expect(taken.code).not.toBe(0);
    expect(taken.stderr).toContain("已經有文章用這個網址");
    expect(taken.stderr).toContain(id);
    const noSource = await ok(["article", "update", id, "--no-source"]);
    expect(noSource.article.sourceUrl).toBeUndefined();
    const bothSource = await think(url, ["article", "update", id, "--source", "https://example.com/a", "--no-source"]);
    expect(bothSource.code).not.toBe(0);

    // there is no publishing any more: the flags are gone
    expect((await think(url, ["article", "update", id, "--public"])).code).not.toBe(0);
    await ok(["article", "update", "快思慢想", "--unfiled"]);
    expect((await ok(["articles", "--unfiled"])).map((a: any) => a.id)).toContain(id);
    const notEmpty = await think(url, ["folder", "delete", "認知心理學"]);
    expect(notEmpty.code).toBe(0);
    await ok(["article", "delete", id]);
    expect((await think(url, ["article", "read", id])).code).not.toBe(0);
  });

  it("refuses to delete a folder with something in it", async () => {
    await ok(["folder", "create", "滿的"]);
    await ok(["article", "create", "裡面", "--folder", "滿的", "--text", "x"]);
    const r = await think(url, ["folder", "delete", "滿的"]);
    expect(r.code).not.toBe(0);
    expect(r.stderr).toContain("清空");
  });

  it("finds articles with think search", async () => {
    await ok(["article", "create", "錨定效應", "--text", "第一印象左右判斷"]);
    const r = await ok(["search", "第一印象"]);
    expect(r.articles.map((a: any) => a.article.label)).toEqual(["錨定效應"]);
  });

  it("saves a web page as an article, once", async () => {
    await ok(["folder", "create", "收藏"]);
    const saved = await ok(["article", "save", `${siteUrl}/post`, "--folder", "收藏"]);
    expect(saved).toMatchObject({ existing: false, article: { title: "網頁文章", sourceUrl: `${siteUrl}/post` }, folder: "收藏" });
    expect(saved.article.body).toContain("第 1 段");
    expect(saved.url).toBe(`${url}/read/${saved.article.id}`);
    const again = await ok(["article", "save", `${siteUrl}/post#top`]);
    expect(again).toMatchObject({ existing: true, article: { id: saved.article.id } });
    const missing = await think(url, ["article", "save", `${siteUrl}/gone`]);
    expect(missing.code).not.toBe(0);
    expect(missing.stderr).toContain("抓不到這個網頁");
    const bad = await think(url, ["article", "save", "ftp://example.com/x"]);
    expect(bad.stderr).toContain("http:// 或 https://");
  });
});

describe("think: feeds and the inbox", () => {
  it("subscribes, lists the inbox, saves one entry and skips another", async () => {
    const added = await ok(["feed", "add", `${siteUrl}/rss`]);
    expect(added).toMatchObject({ existing: false, feed: { title: "測試站", url: `${siteUrl}/rss` } });
    expect((await ok(["feed", "add", `${siteUrl}/rss`])).existing).toBe(true);
    const feedId = added.feed.id;

    const feeds = await ok(["feeds"]);
    expect(feeds).toEqual([expect.objectContaining({ id: feedId, title: "測試站", unread: 2 })]);
    await ok(["feed", "rename", "測試站", "我的站"]);
    expect((await ok(["feeds"]))[0].title).toBe("我的站");

    const inbox = await ok(["inbox", "--feed", "我的站"]);
    expect(inbox.map((i: any) => i.title).sort()).toEqual(["第一篇", "第二篇"]);
    const first = inbox.find((i: any) => i.title === "第一篇");
    const second = inbox.find((i: any) => i.title === "第二篇");
    expect(first).toMatchObject({ feed: "我的站", url: `${siteUrl}/post?from=rss`, summary: "第一篇的摘要" });

    await ok(["folder", "create", "從訂閱"]);
    // without a folder its full text is fetched and it stays in the inbox
    const fetched = await ok(["inbox", "save", first.id]);
    expect(fetched).toMatchObject({ existing: false, inbox: true, article: { sourceUrl: `${siteUrl}/post?from=rss` } });
    expect(fetched.url).toBe(`${url}/inbox/read/${fetched.article.id}`);
    expect((await ok(["inbox", "--feed", "我的站"])).find((i: any) => i.id === first.id))
      .toMatchObject({ article: { id: fetched.article.id, translated: false }, daysLeft: 30, read: fetched.url });
    const saved = await ok(["inbox", "save", first.id, "--folder", "從訂閱"]);
    expect(saved).toMatchObject({ article: { sourceUrl: `${siteUrl}/post?from=rss` }, folder: "從訂閱" });
    expect(saved.url).toBe(`${url}/read/${saved.article.id}`);
    const failed = await think(url, ["inbox", "save", second.id]);
    expect(failed.code).not.toBe(0);
    expect(failed.stderr).toContain("抓不到這個網頁");
    expect(await ok(["inbox", "skip", second.id])).toEqual({ skipped: second.id, title: "第二篇" });
    expect(await ok(["inbox"])).toEqual([]);
    const gone = await think(url, ["inbox", "skip", second.id]);
    expect(gone.stderr).toContain("收件匣裡沒有");

    expect(await ok(["feed", "refresh", "我的站"])).toMatchObject({ feedId, added: 0 });
    expect(await ok(["inbox", "skip", "--feed", "我的站"])).toEqual({ feed: "我的站", skipped: 0 });
    expect((await think(url, ["inbox", "skip"])).stderr).toContain("--feed");
    expect(await ok(["feed", "remove", feedId])).toEqual({ removed: feedId, title: "我的站" });
    expect(await ok(["feeds"])).toEqual([]);
    expect((await think(url, ["feed", "remove", "我的站"])).stderr).toContain("找不到訂閱");
  }, 30_000); // about 25 CLI runs: too many for the default 5s on a 2-CPU CI

  it("refuses an address that has no feed", async () => {
    const r = await think(url, ["feed", "add", `${siteUrl}/post`]);
    expect(r.code).not.toBe(0);
    expect(r.stderr).toContain("找不到 RSS");
  });

  it("brings in an OPML file", async () => {
    const opml = file("subs.opml", `<?xml version="1.0"?><opml version="2.0"><body>
      <outline text="測試站" type="rss" xmlUrl="${siteUrl}/rss?opml"/>
      <outline text="壞的" type="rss" xmlUrl="${siteUrl}/gone"/>
    </body></opml>`);
    const rows = await ok(["feed", "import", opml]);
    expect(rows.map((r: any) => r.status).sort()).toEqual(["added", "failed"]);
    const all = await ok(["feed", "refresh"]);
    expect(all).toHaveLength(1);
    await ok(["feed", "remove", rows.find((r: any) => r.status === "added").feedId]);
  });
});

describe("think: HTML articles", () => {
  it("creates one from a file, named by the page, cleaned, and replaces it with --base", async () => {
    await ok(["folder", "create", "新聞"]);
    const page = file("today.html", "<html><head><title>2026-11-18 日報</title><style>h1{color:red}</style></head><body><h1>日報</h1><script>alert(1)</script><p>今天</p></body></html>");
    const { article } = await ok(["article", "create", "--html", "--file", page, "--folder", "新聞"]);
    expect(article).toMatchObject({ title: "2026-11-18 日報", format: "html", body: "<style>h1{color:red}</style><h1>日報</h1><p>今天</p>" });
    const listed = await ok(["articles", "--folder", "新聞"]);
    expect(listed.map((a: any) => a.id)).toContain(article.id);
    const next = file("next.html", "<p>更新了</p>");
    const updated = (await ok(["article", "update", article.id, "--base", "1", "--file", next])).article;
    expect(updated).toMatchObject({ body: "<p>更新了</p>", version: 2, title: "2026-11-18 日報" });
  });

  it("needs a body", async () => {
    const empty = await think(url, ["article", "create", "--html", "--text", " "]);
    expect(empty.code).not.toBe(0);
    const { article } = await ok(["article", "create", "--html", "--text", "<p>x</p>"]);
    expect(article.title).toBe("未命名");
  });
});

describe("think: articles in the inbox", () => {
  it("saves a page into the inbox without a folder, reads it there and keeps it in 文件", async () => {
    const saved = await ok(["article", "save", `${siteUrl}/post?inbox`]);
    expect(saved).toMatchObject({ existing: false, inbox: true, folder: null, article: { title: "網頁文章" } });
    expect(saved.url).toBe(`${url}/inbox/read/${saved.article.id}`);
    const listed = (await ok(["inbox"])).find((i: any) => i.id === saved.article.id);
    expect(listed).toMatchObject({ origin: "saved", feed: "存網址", article: { id: saved.article.id } });
    const read = await ok(["article", "read", saved.article.id]);
    expect(read).toMatchObject({ inbox: true, article: { id: saved.article.id }, url: saved.url });
    await ok(["folder", "create", "放好的"]);
    const kept = await ok(["inbox", "keep", saved.article.id, "--folder", "放好的"]);
    expect(kept).toMatchObject({ article: { id: saved.article.id }, folder: "放好的", url: `${url}/read/${saved.article.id}` });
    expect((await ok(["article", "read", saved.article.id])).inbox).toBe(false);
    expect((await ok(["inbox"])).some((i: any) => i.id === saved.article.id)).toBe(false);
  });

  it("sends content of any format in, under its own name, replacing what has the same key", async () => {
    const first = await ok(["inbox", "add", "11/24 日報", "--text", "# 頭條\n\n舊的", "--source", "每日新聞", "--key", "news:11-24"]);
    expect(first).toMatchObject({ replaced: false, article: { title: "11/24 日報" } });
    expect(first.url).toBe(`${url}/inbox/read/${first.article.id}`);
    const again = await ok(["inbox", "add", "11/24 日報", "--text", "新的", "--source", "每日新聞", "--key", "news:11-24"]);
    expect(again).toMatchObject({ replaced: true, article: { id: first.article.id, body: "新的" } });
    const page = await ok(["inbox", "add", "--html", "--file", file("news.html", "<title>HTML 日報</title><p>段落</p><script>x()</script>"), "--source", "每日新聞"]);
    expect(page.article).toMatchObject({ title: "HTML 日報", format: "html" });
    expect(page.article.body).not.toContain("script");
    const mine = (await ok(["inbox"])).filter((i: any) => i.feed === "每日新聞").map((i: any) => i.title).sort();
    expect(mine).toEqual(["11/24 日報", "HTML 日報"]);
    const empty = await think(url, ["inbox", "add", "空的"]);
    expect(empty.stderr).toContain("要給內文");
  });

  it("skips one and brings it back as it was", async () => {
    const sent = await ok(["inbox", "add", "略過再拿回", "--text", "內文"]);
    expect(await ok(["inbox", "skip", sent.article.id])).toMatchObject({ skipped: sent.article.id });
    expect((await ok(["inbox"])).some((i: any) => i.id === sent.article.id)).toBe(false);
    expect(await ok(["inbox", "unskip", sent.article.id])).toEqual({ unskipped: sent.article.id });
    expect((await ok(["inbox"])).some((i: any) => i.id === sent.article.id)).toBe(true);
    const again = await think(url, ["inbox", "unskip", sent.article.id]);
    expect(again.code).not.toBe(0);
  });
});
