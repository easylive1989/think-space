import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";
import { ImportError, type PageClipper, type PageReader } from "../src/application/page-reader";
import type { FeedReader } from "../src/application/feed-reader";

const send = (app: ReturnType<typeof makeApp>["app"], method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(path, body === undefined ? { method, headers: cookie ? { cookie } : {} } : { method, ...json(body, cookie) });

const feedReader: FeedReader = {
  async discover(url) {
    if (url.includes("none")) throw new ImportError("no_feed");
    if (url.includes("slow")) throw new ImportError("timeout");
    return { url, feed: { title: "部落格", items: [{ guid: "1", url: "https://blog.example/1", title: "第一篇", summary: "摘要" }] } };
  },
  async fetch() { return { status: "unchanged" }; },
  async readTranscript() { return ""; },
  async parseOpml(xml) {
    if (xml.includes("slow")) throw new ImportError("too_large");
    return xml.includes("outline") ? [{ url: "https://opml.example/feed", title: "O" }] : []; },
};
const pageReader: PageReader = { async read(url) { return { url, title: "存下的", markdown: "內文\n" }; } };
const pageClipper: PageClipper = { async clip() { return { title: "剪下的", markdown: "逐字稿\n" }; } };
const app = () => makeApp({ feedReader, pageReader, pageClipper });

describe("feeds and inbox API", () => {
  it("answers visitors with the same 401 everywhere, whatever exists", async () => {
    const { app: a, services } = app();
    const { feed } = await services.feeds.subscribe("https://blog.example/feed");
    const [item] = services.feeds.inbox();
    const bodies = new Set<string>();
    const calls: [string, string, unknown?][] = [
      ["GET", "/api/feeds"], ["POST", "/api/feeds", { url: "https://x.example/" }], ["PATCH", `/api/feeds/${feed.id}`, { title: "x" }],
      ["PATCH", "/api/feeds/nope", { title: "x" }],
      ["PATCH", `/api/feeds/${feed.id}`, { url: "https://other.example/feed" }], ["DELETE", `/api/feeds/${feed.id}`], ["POST", `/api/feeds/${feed.id}/refresh`],
      ["POST", "/api/feeds/refresh"], ["POST", "/api/feeds/opml", { opml: "<opml/>" }],
      ["GET", "/api/inbox"], ["GET", `/api/inbox?feed=${feed.id}`], ["POST", `/api/inbox/${item!.id}/save`, {}],
      ["POST", `/api/inbox/${item!.id}/clip`, { html: "<p>x</p>" }], ["POST", "/api/inbox/nope/clip", { html: "<p>x</p>" }],
      ["POST", `/api/inbox/${item!.id}/skip`], ["POST", "/api/inbox/nope/skip"],
      ["GET", "/api/inbox?state=skipped"], ["GET", "/api/inbox?state=saved"], ["GET", "/api/inbox?state=nope"],
      ["POST", `/api/inbox/${item!.id}/restore`], ["POST", "/api/inbox/nope/restore"],
      ["POST", `/api/feeds/${feed.id}/skip-all`], ["POST", "/api/feeds/nope/skip-all"],
    ];
    for (const [method, path, body] of calls) {
      const res = await send(a, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    expect(services.feeds.list()).toHaveLength(1);
  });

  it("moves a subscription to another address, with its name and group in the same request", async () => {
    const { app: a, services } = app();
    const cookie = await login(a);
    const { feed } = await services.feeds.subscribe("https://blog.example/feed");
    const other = (await services.feeds.subscribe("https://other.example/feed")).feed;
    const moved = await send(a, "PATCH", `/api/feeds/${feed.id}`, { url: "https://moved.example/feed", title: "搬家了" }, cookie);
    expect(moved.status).toBe(200);
    expect(await moved.json()).toMatchObject({ id: feed.id, url: "https://moved.example/feed", title: "搬家了" });
    const answers: [unknown, number, string][] = [
      [{ url: "https://none.example/" }, 422, "no_feed"], [{ url: "https://slow.example/" }, 504, "timeout"],
      [{ url: "ftp://x" }, 400, "invalid_url"], [{ url: other.url }, 409, "already_subscribed"],
      [{ url: "https://none.example/", title: "不改" }, 422, "no_feed"],
    ];
    for (const [body, status, error] of answers) {
      const res = await send(a, "PATCH", `/api/feeds/${feed.id}`, body, cookie);
      expect([res.status, await res.json()], JSON.stringify(body)).toEqual([status, { error }]);
    }
    // a refused address changes nothing else either
    expect(services.feeds.list().find((f) => f.id === feed.id)).toMatchObject({ url: "https://moved.example/feed", title: "搬家了" });
    expect((await send(a, "PATCH", "/api/feeds/nope", { url: "https://x.example/feed" }, cookie)).status).toBe(404);
  });

  it("subscribes, lists, renames, refreshes and unsubscribes", async () => {
    const { app: a } = app();
    const cookie = await login(a);
    const made = await send(a, "POST", "/api/feeds", { url: "https://blog.example/feed" }, cookie);
    expect(made.status).toBe(201);
    const { feed } = await made.json();
    expect(feed).toMatchObject({ title: "部落格", url: "https://blog.example/feed" });
    const again = await send(a, "POST", "/api/feeds", { url: "https://blog.example/feed" }, cookie);
    expect([again.status, (await again.json()).existing]).toEqual([200, true]);
    expect(await (await send(a, "GET", "/api/feeds", undefined, cookie)).json()).toEqual([expect.objectContaining({ id: feed.id, unread: 1 })]);
    expect(await (await send(a, "PATCH", `/api/feeds/${feed.id}`, { title: "新名" }, cookie)).json()).toMatchObject({ title: "新名" });
    expect(await (await send(a, "POST", `/api/feeds/${feed.id}/refresh`, undefined, cookie)).json()).toEqual({ feedId: feed.id, added: 0 });
    expect(await (await send(a, "POST", "/api/feeds/refresh", undefined, cookie)).json()).toEqual([{ feedId: feed.id, added: 0 }]);
    expect((await send(a, "POST", "/api/feeds/nope/refresh", undefined, cookie)).status).toBe(404);
    expect((await send(a, "PATCH", "/api/feeds/nope", { title: "x" }, cookie)).status).toBe(404);
    expect((await send(a, "DELETE", `/api/feeds/${feed.id}`, undefined, cookie)).status).toBe(204);
    expect((await send(a, "DELETE", `/api/feeds/${feed.id}`, undefined, cookie)).status).toBe(404);
    const answers: [unknown, number, string][] = [
      [{ url: "https://none.example/" }, 422, "no_feed"], [{ url: "https://slow.example/" }, 504, "timeout"],
      [{ url: "ftp://x" }, 400, "invalid_url"], [{}, 400, "invalid_body"],
    ];
    for (const [body, status, error] of answers) {
      const res = await send(a, "POST", "/api/feeds", body, cookie);
      expect([res.status, await res.json()], JSON.stringify(body)).toEqual([status, { error }]);
    }
  });

  it("saves and skips inbox entries", async () => {
    const { app: a, services } = app();
    const cookie = await login(a);
    const folder = services.reading.createFolder("讀過");
    const { feed } = await services.feeds.subscribe("https://blog.example/feed");
    const inbox = await (await send(a, "GET", `/api/inbox?feed=${feed.id}`, undefined, cookie)).json();
    expect(inbox).toEqual([expect.objectContaining({ title: "第一篇", feedTitle: "部落格", summary: "摘要" })]);
    const saved = await send(a, "POST", `/api/inbox/${inbox[0].id}/save`, { folderId: folder.id }, cookie);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ article: { existing: false, article: { title: "存下的", folderId: folder.id } } });
    expect(await (await send(a, "GET", "/api/inbox", undefined, cookie)).json()).toEqual([]);
    expect((await send(a, "POST", `/api/inbox/${inbox[0].id}/skip`, undefined, cookie)).status).toBe(204);
    expect((await send(a, "POST", "/api/inbox/nope/skip", undefined, cookie)).status).toBe(404);
    expect((await send(a, "POST", "/api/inbox/nope/save", {}, cookie)).status).toBe(404);
    expect((await send(a, "POST", `/api/inbox/${inbox[0].id}/save`, { folderId: "nope" }, cookie)).status).toBe(400);
  });

  it("lists skipped and saved entries and brings a skipped one back", async () => {
    const { app: a, services } = app();
    const cookie = await login(a);
    const { feed } = await services.feeds.subscribe("https://blog.example/feed");
    const [item] = services.feeds.inbox();
    expect(await (await send(a, "GET", "/api/inbox?state=skipped", undefined, cookie)).json()).toEqual([]);
    expect((await send(a, "POST", `/api/inbox/${item!.id}/restore`, undefined, cookie)).status).toBe(409);
    await send(a, "POST", `/api/inbox/${item!.id}/skip`, undefined, cookie);
    const skipped = await (await send(a, "GET", `/api/inbox?state=skipped&feed=${feed.id}`, undefined, cookie)).json();
    expect(skipped).toEqual([expect.objectContaining({ id: item!.id, title: "第一篇", handledAt: expect.any(Number) })]);
    expect((await send(a, "GET", "/api/inbox?state=nope", undefined, cookie)).status).toBe(400);
    expect((await send(a, "POST", "/api/inbox/nope/restore", undefined, cookie)).status).toBe(404);
    expect((await send(a, "POST", `/api/inbox/${item!.id}/restore`, undefined, cookie)).status).toBe(204);
    expect(await (await send(a, "GET", "/api/inbox", undefined, cookie)).json()).toEqual([expect.objectContaining({ id: item!.id })]);
    const saved = await (await send(a, "POST", `/api/inbox/${item!.id}/save`, {}, cookie)).json();
    expect(await (await send(a, "GET", "/api/inbox?state=saved", undefined, cookie)).json())
      .toEqual([expect.objectContaining({ id: item!.id, articleId: saved.article.article.id })]);
  });

  it("reads an inbox entry from a page the browser clipped, keeping it in the inbox", async () => {
    const { app: a, services } = app();
    const cookie = await login(a);
    const [item] = (await services.feeds.subscribe("https://blog.example/feed"), services.feeds.inbox());
    expect((await send(a, "POST", `/api/inbox/${item!.id}/clip`, {}, cookie)).status).toBe(400);
    expect((await send(a, "POST", "/api/inbox/nope/clip", { html: "<p>x</p>" }, cookie)).status).toBe(404);
    const read = await send(a, "POST", `/api/inbox/${item!.id}/clip`, { title: "t", html: "<p>x</p>" }, cookie);
    expect(read.status).toBe(200);
    const body = await read.json() as { article: { id: string } };
    expect(body).toMatchObject({ article: { title: "剪下的" }, inDocs: false });
    expect(await (await send(a, "GET", "/api/inbox", undefined, cookie)).json()).toEqual([
      expect.objectContaining({ id: item!.id, origin: "feed", article: expect.objectContaining({ id: body.article.id }) })]);
  });

  it("reads, opens, skips, brings back and keeps an entry's article in the inbox", async () => {
    const { app: a, services } = app();
    const cookie = await login(a);
    const folder = services.reading.createFolder("讀過");
    const [item] = (await services.feeds.subscribe("https://blog.example/feed"), services.feeds.inbox());
    const read = await (await send(a, "POST", `/api/inbox/${item!.id}/read`, undefined, cookie)).json() as { article: { id: string }; inDocs: boolean };
    expect(read.inDocs).toBe(false);
    const id = read.article.id;
    const open = await send(a, "GET", `/api/inbox/${id}`, undefined, cookie);
    expect(open.status).toBe(200);
    const article = await open.json();
    expect(article).toMatchObject({ id, sourceUrl: "https://blog.example/1", inboxSince: expect.any(Number) });
    expect(article).not.toHaveProperty("inboxKey");
    expect((await send(a, "GET", `/api/articles/${id}`, undefined, cookie)).status).toBe(404);
    expect((await send(a, "POST", `/api/inbox/${item!.id}/skip`, undefined, cookie)).status).toBe(204);
    expect((await send(a, "GET", `/api/inbox/${id}`, undefined, cookie)).status).toBe(404);
    expect((await send(a, "POST", `/api/inbox/${item!.id}/unskip`, undefined, cookie)).status).toBe(204);
    expect((await send(a, "POST", `/api/inbox/${item!.id}/unskip`, undefined, cookie)).status).toBe(404);
    const kept = await send(a, "POST", `/api/inbox/${id}/keep`, { folderId: folder.id }, cookie);
    expect(await kept.json()).toMatchObject({ existing: false, article: { id, folderId: folder.id } });
    // in 文件 now: the inbox's page goes there
    const gone = await send(a, "GET", `/api/inbox/${id}`, undefined, cookie);
    expect([gone.status, await gone.json()]).toEqual([404, { error: "not_found", inDocs: true }]);
    expect((await send(a, "GET", `/api/articles/${id}`, undefined, cookie)).status).toBe(200);
    expect(await (await send(a, "GET", "/api/inbox/sources", undefined, cookie)).json()).toEqual([{ source: null, unread: 0 }]);
    for (const path of [`/api/inbox/${id}`, "/api/inbox/sources"]) expect((await send(a, "GET", path)).status).toBe(401);
    for (const path of ["read", "keep", "skip", "unskip"]) expect((await send(a, "POST", `/api/inbox/${id}/${path}`, {})).status).toBe(401);
  });

  it("skips everything a subscription has waiting", async () => {
    const { app: a, services } = app();
    const cookie = await login(a);
    const { feed } = await services.feeds.subscribe("https://blog.example/feed");
    const res = await send(a, "POST", `/api/feeds/${feed.id}/skip-all`, undefined, cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ skipped: 1 });
    expect(await (await send(a, "GET", "/api/inbox", undefined, cookie)).json()).toEqual([]);
    expect((await send(a, "POST", "/api/feeds/nope/skip-all", undefined, cookie)).status).toBe(404);
  });

  it("imports an OPML file", async () => {
    const { app: a } = app();
    const cookie = await login(a);
    const res = await send(a, "POST", "/api/feeds/opml", { opml: "<opml><outline/></opml>" }, cookie);
    expect(await res.json()).toEqual([expect.objectContaining({ url: "https://opml.example/feed", status: "added" })]);
    expect((await send(a, "POST", "/api/feeds/opml", { opml: 3 }, cookie)).status).toBe(400);
    const slow = await send(a, "POST", "/api/feeds/opml", { opml: "slow" }, cookie);
    expect(slow.status).toBe(413);
    expect(await slow.json()).toEqual({ error: "too_large" });
  });
});

describe("feed groups API", () => {
  it("answers visitors with the same 401 everywhere, whatever exists", async () => {
    const { app: a, services } = app();
    const group = services.feedGroups.create("技術");
    const bodies = new Set<string>();
    const calls: [string, string, unknown?][] = [
      ["GET", "/api/feed-groups"], ["POST", "/api/feed-groups", { name: "x" }],
      ["PATCH", `/api/feed-groups/${group.id}`, { name: "x" }], ["PATCH", "/api/feed-groups/nope", { name: "x" }],
      ["DELETE", `/api/feed-groups/${group.id}`], ["DELETE", "/api/feed-groups/nope"],
    ];
    for (const [method, path, body] of calls) {
      const res = await send(a, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    expect(services.feedGroups.list()).toHaveLength(1);
  });

  it("creates, renames, lists and deletes groups", async () => {
    const { app: a } = app();
    const cookie = await login(a);
    const made = await send(a, "POST", "/api/feed-groups", { name: "  技術 " }, cookie);
    expect(made.status).toBe(201);
    const group = await made.json();
    expect(group).toMatchObject({ name: "技術" });
    await send(a, "POST", "/api/feed-groups", { name: "中文" }, cookie);
    const renamed = await send(a, "PATCH", `/api/feed-groups/${group.id}`, { name: "Flutter" }, cookie);
    expect(await renamed.json()).toMatchObject({ id: group.id, name: "Flutter" });
    expect((await (await send(a, "GET", "/api/feed-groups", undefined, cookie)).json()).map((g: any) => g.name)).toEqual(["Flutter", "中文"]);
    expect((await send(a, "PATCH", "/api/feed-groups/nope", { name: "x" }, cookie)).status).toBe(404);
    for (const body of [{ name: "  " }, {}, { name: "x".repeat(201) }]) {
      expect((await send(a, "POST", "/api/feed-groups", body, cookie)).status).toBe(400);
    }
    expect((await send(a, "DELETE", `/api/feed-groups/${group.id}`, undefined, cookie)).status).toBe(204);
    expect((await send(a, "DELETE", `/api/feed-groups/${group.id}`, undefined, cookie)).status).toBe(404);
    expect((await (await send(a, "GET", "/api/feed-groups", undefined, cookie)).json()).map((g: any) => g.name)).toEqual(["中文"]);
  });

  it("moves a subscription into a group and out of it, refusing unknown groups", async () => {
    const { app: a } = app();
    const cookie = await login(a);
    const { feed } = await (await send(a, "POST", "/api/feeds", { url: "https://blog.example/feed" }, cookie)).json();
    const group = await (await send(a, "POST", "/api/feed-groups", { name: "技術" }, cookie)).json();
    const moved = await send(a, "PATCH", `/api/feeds/${feed.id}`, { groupId: group.id }, cookie);
    expect(await moved.json()).toMatchObject({ id: feed.id, title: "部落格", groupId: group.id, updatedAt: feed.updatedAt });
    expect((await (await send(a, "GET", "/api/feeds", undefined, cookie)).json())[0].groupId).toBe(group.id);
    expect((await send(a, "PATCH", `/api/feeds/${feed.id}`, { groupId: "nope" }, cookie)).status).toBe(400);
    expect((await send(a, "PATCH", `/api/feeds/${feed.id}`, {}, cookie)).status).toBe(400);
    const out = await (await send(a, "PATCH", `/api/feeds/${feed.id}`, { groupId: null }, cookie)).json();
    expect(out.groupId).toBeUndefined();
    // deleting a group leaves its subscriptions ungrouped
    await send(a, "PATCH", `/api/feeds/${feed.id}`, { groupId: group.id, title: "改名" }, cookie);
    await send(a, "DELETE", `/api/feed-groups/${group.id}`, undefined, cookie);
    const [listed] = await (await send(a, "GET", "/api/feeds", undefined, cookie)).json();
    expect(listed.title).toBe("改名");
    expect(listed.groupId).toBeUndefined();
  });
});
