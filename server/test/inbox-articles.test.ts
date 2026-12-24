import { describe, expect, it } from "vitest";
import { login, makeApp } from "./helpers";
import { holdArticle, inInbox, keepArticle, newArticle } from "../src/domain/article";
import { DomainError } from "../src/domain/errors";
import { migrate } from "../src/db/schema";
import { FakeTranslator } from "./fakes/fake-translator";

/**
 * 收件匣裡的文章 (docs/superpowers/specs/2026-11-24-inbox-articles-design.md): an article not yet kept in 文件 is
 * the inbox's alone. Every API of 文件 answers as if it were not there, until it is kept.
 */

describe("an article's inbox rules", () => {
  it("holds a new article in the inbox: no folder, from now", () => {
    const a = holdArticle(newArticle("a1", { title: "T", body: "b", folderId: "f1" }, 5), { source: "每日新聞", key: "news:1" }, 7);
    expect(a).toMatchObject({ id: "a1", inboxSince: 7, inboxSource: "每日新聞", inboxKey: "news:1" });
    expect(a.folderId).toBeUndefined();
    expect(a).not.toHaveProperty("isPublic");
    expect(inInbox(a)).toBe(true);
  });

  it("keeps it in a folder (or 未分類) without an edit: the version and the time it was edited stay", () => {
    const held = holdArticle(newArticle("a1", { title: "T", body: "b" }, 5), {}, 7);
    const kept = keepArticle({ ...held, translatedAt: 9, version: 3 }, "f1");
    expect(kept).toMatchObject({ folderId: "f1", version: 3, updatedAt: 5, translatedAt: 9 });
    expect(inInbox(kept)).toBe(false);
    expect("inboxSince" in kept || "inboxSource" in kept || "inboxKey" in kept || "inboxSkippedAt" in kept).toBe(false);
    expect(keepArticle(held, null).folderId).toBeUndefined();
  });

  it("refuses to keep an article already in 文件", () => {
    expect(() => keepArticle(newArticle("a1", { title: "T", body: "b" }, 5), null)).toThrow(DomainError);
  });
});

async function setUp() {
  const made = makeApp();
  const cookie = await login(made.app);
  const { services } = made;
  const space = services.spaces.create("白板甲");
  const held = services.reading.addToInbox({
    title: "收件匣裡的獨角鯨", body: `提到 [[${space.id}|白板甲]]，獨角鯨的文章。`, sourceUrl: "https://example.com/narwhal",
  });
  return { ...made, cookie, space, held };
}

describe("an article in the inbox", () => {
  it("is not in 文件: listing, reading, editing and deleting all answer as if it were not there", async () => {
    const { app, cookie, held } = await setUp();
    const get = (path: string, init: RequestInit = {}) =>
      app.request(path, { ...init, headers: { cookie, "content-type": "application/json", ...(init.headers ?? {}) } });
    expect((await (await get("/api/articles")).json() as { id: string }[]).map((a) => a.id)).not.toContain(held.id);
    // the owner is told to read it in the inbox; a visitor gets the 401 of any article
    const owners = await get(`/api/articles/${held.id}`);
    expect([owners.status, await owners.json()]).toEqual([404, { error: "not_found", inbox: true }]);
    const visitors = await app.request(`/api/articles/${held.id}`);
    expect([visitors.status, await visitors.text()]).toEqual([401, JSON.stringify({ error: "unauthorized" })]);
    expect((await get(`/api/articles/${held.id}`, { method: "PATCH", body: JSON.stringify({ base: 1, title: "改" }) })).status).toBe(404);
    expect((await get(`/api/articles/${held.id}`, { method: "DELETE" })).status).toBe(404);
  });

  it("is found by no search, mention candidate, lookup nor backlink", async () => {
    const { app, cookie, space, held } = await setUp();
    const json = async (path: string) => (await app.request(path, { headers: { cookie } })).json();
    const search = await json(`/api/search?q=${encodeURIComponent("獨角鯨")}`) as { articles: unknown[] };
    expect(search.articles).toEqual([]);
    const targets = JSON.stringify(await json(`/api/elements/search?q=${encodeURIComponent("獨角鯨")}&limit=10`));
    expect(targets).not.toContain(held.id);
    // as an id that is nowhere: the owner reads it as gone
    expect(await json(`/api/elements/lookup?ids=${held.id}`)).toEqual([{ status: "deleted", id: held.id }]);
    expect(JSON.stringify(await json(`/api/spaces/${space.id}/mentioned-by`))).not.toContain(held.id);
  });

  it("is not a book's notes", async () => {
    const { services, held } = await setUp();
    const book = services.listedBooks.create({ title: "書" });
    expect(() => services.listedBooks.edit(book.id, { notesArticleId: held.id }, book.version)).toThrow(DomainError);
  });

  it("is still the one article saved from its address", async () => {
    const { services, held } = await setUp();
    const again = await services.reading.importArticle("https://example.com/narwhal");
    expect(again).toMatchObject({ existing: true, article: { id: held.id } });
  });

  it("tells how its transcript and translation stand, as an article of 文件's would", async () => {
    const { app, cookie, held } = await setUp();
    for (const path of ["transcription", "translation"]) {
      const res = await app.request(`/api/articles/${held.id}/${path}`, { headers: { cookie } });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ state: "idle" });
    }
    expect((await app.request(`/api/articles/${held.id}/transcription`)).status).toBe(401);
  });

  it("remembers where it was played", async () => {
    const { app, cookie, services, held } = await setUp();
    const res = await app.request(`/api/articles/${held.id}/played`, {
      method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ seconds: 42 }),
    });
    expect(res.status).toBe(204);
    expect(services.reading.getInboxArticle(held.id)?.playedTo).toBe(42);
  });

  it("is kept in 文件 by the owner: then it is found, mentions and is read like any article, its version as it was", async () => {
    const { app, cookie, services, space, held } = await setUp();
    const folder = services.reading.createFolder("AI 工程");
    expect((await app.request(`/api/inbox/${held.id}/keep`, { method: "POST" })).status).toBe(401);
    const res = await app.request(`/api/inbox/${held.id}/keep`, {
      method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ folderId: folder.id }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ existing: false, article: { id: held.id, folderId: folder.id, version: held.version } });
    const json = async (path: string) => (await app.request(path, { headers: { cookie } })).json();
    expect(await json(`/api/articles/${held.id}`)).toMatchObject({ id: held.id, folderId: folder.id });
    expect((await json(`/api/search?q=${encodeURIComponent("獨角鯨")}`) as { articles: { article: { id: string } }[] }).articles.map((a) => a.article.id)).toEqual([held.id]);
    expect(JSON.stringify(await json(`/api/spaces/${space.id}/mentioned-by`))).toContain(held.id);
    expect(services.reading.getInboxArticle(held.id)).toBeUndefined();
  });

  it("is kept in 未分類 when no folder is named; a missing folder or an article already in 文件 is refused", async () => {
    const { app, cookie, services, held } = await setUp();
    const post = (id: string, body: unknown) => app.request(`/api/inbox/${id}/keep`, {
      method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    expect((await post(held.id, { folderId: "nope" })).status).toBe(400);
    expect(services.reading.getInboxArticle(held.id)).toBeDefined();
    const res = await post(held.id, {});
    expect(res.status).toBe(200);
    expect((await res.json() as { article: { folderId?: string } }).article.folderId).toBeUndefined();
    expect((await post(held.id, {})).status).toBe(404);
    expect((await post("nope", {})).status).toBe(404);
  });
});

describe("translating an article in the inbox", () => {
  const start = (app: ReturnType<typeof makeApp>["app"], id: string, cookie: string) =>
    app.request(`/api/articles/${id}/translate`, { method: "POST", headers: { cookie, "X-Think-Key-Anthropic": "sk-ant-good-1234" } });

  it("replaces its text in the inbox, still out of search", async () => {
    const translator = new FakeTranslator();
    const { app, services } = makeApp({ translator });
    const cookie = await login(app);
    const held = services.reading.addToInbox({ title: "Narwhal", body: "Hello narwhal." });
    expect((await start(app, held.id, cookie)).status).toBe(202);
    await services.translations.settled(held.id);
    expect(services.reading.getInboxArticle(held.id)).toMatchObject({ title: "譯:Narwhal", body: "譯:Hello narwhal.", version: 2 });
    expect(services.reading.getArticle(held.id)).toBeUndefined();
    const search = await (await app.request(`/api/search?q=${encodeURIComponent("narwhal")}`, { headers: { cookie } })).json() as { articles: unknown[] };
    expect(search.articles).toEqual([]);
  });

  it("writes the translation into 文件 when it was kept meanwhile", async () => {
    const translator = new FakeTranslator();
    const { app, services } = makeApp({ translator });
    const cookie = await login(app);
    const held = services.reading.addToInbox({ title: "Narwhal", body: "Hello narwhal." });
    translator.held = true;
    expect((await start(app, held.id, cookie)).status).toBe(202);
    services.reading.keepArticle(held.id, null);
    translator.release();
    await services.translations.settled(held.id);
    expect(services.reading.getArticle(held.id)).toMatchObject({ title: "譯:Narwhal", version: 2 });
    const search = await (await app.request(`/api/search?q=${encodeURIComponent("譯:Hello")}`, { headers: { cookie } })).json() as { articles: unknown[] };
    expect(search.articles).toHaveLength(1);
  });
});

describe("opening the database", () => {
  it("lets go of the inbox for an article an older release moved into a folder or made public", () => {
    const { db, services } = makeApp();
    const folder = services.reading.createFolder("讀書");
    const a = services.reading.addToInbox({ title: "被舊版搬走", body: "舊版搬走的獨角鯨" });
    const b = services.reading.addToInbox({ title: "還在收件匣", body: "還在的獨角鯨" });
    db.prepare("UPDATE articles SET folder_id = ? WHERE id = ?").run(folder.id, a.id);
    migrate(db);
    expect(services.reading.getArticle(a.id)).toMatchObject({ id: a.id, folderId: folder.id });
    expect(services.reading.getInboxArticle(b.id)).toBeDefined();
  });

  it("takes out of search what an older release indexed of an article still in the inbox", () => {
    const { db, services } = makeApp();
    const a = services.reading.addToInbox({ title: "舊版索引", body: "索引過的獨角鯨" });
    db.prepare("INSERT INTO search_docs (element_id, norm) VALUES (?, ?)").run(a.id, "索引過的獨角鯨");
    migrate(db);
    expect(db.prepare("SELECT 1 FROM search_docs WHERE element_id = ?").get(a.id)).toBeUndefined();
  });
});

describe("thirty days in the inbox", () => {
  const DAY = 86_400_000;

  it("deletes for good what was not put in 文件 within thirty days, translated or not; what was kept stays", async () => {
    const { db, services, clock } = makeApp();
    const old = services.reading.addToInbox({ title: "舊的", body: "舊" });
    const kept = services.reading.addToInbox({ title: "留下的", body: "留" });
    services.reading.keepArticle(kept.id, null);
    services.reading.recordPlayed(old.id, 30);
    clock.t += 29 * DAY;
    const young = services.reading.addToInbox({ title: "新的", body: "新" });
    expect(services.feeds.expireInbox()).toBe(0);
    clock.t += 1 * DAY + 1;
    expect(await services.feeds.refreshAll()).toEqual([]);
    expect(db.prepare("SELECT 1 FROM articles WHERE id = ?").get(old.id)).toBeUndefined();
    expect(db.prepare("SELECT 1 FROM article_played WHERE article_id = ?").get(old.id)).toBeUndefined();
    expect(services.reading.getInboxArticle(young.id)).toBeDefined();
    expect(services.reading.getArticle(kept.id)).toBeDefined();
  });

  it("deletes a skipped one sent in thirty days after the skip, however long it waited before", () => {
    const { db, services, clock } = makeApp();
    const a = services.reading.addToInbox({ title: "略過的", body: "略" });
    clock.t += 29 * DAY;
    expect(services.feeds.skip(a.id)).toBe(true);
    clock.t += 2 * DAY;
    expect(services.feeds.expireInbox()).toBe(0);
    clock.t += 27 * DAY;
    expect(services.feeds.expireInbox()).toBe(0);
    expect(services.reading.getInboxArticle(a.id)?.body).toBe("略");
    clock.t += 1 * DAY + 1;
    expect(services.feeds.expireInbox()).toBe(1);
    expect(db.prepare("SELECT 1 FROM articles WHERE id = ?").get(a.id)).toBeUndefined();
  });

  it("keeps in 未分類 one something points at, instead of deleting it", () => {
    const { services, clock } = makeApp();
    const a = services.reading.addToInbox({ title: "被提到的", body: "內文" });
    const note = services.reading.createArticle({ title: "筆記", body: `見 [[${a.id}|那篇]]` });
    expect(note).toBeDefined();
    clock.t += 31 * DAY;
    expect(services.feeds.expireInbox()).toBe(0);
    expect(services.reading.getArticle(a.id)).toMatchObject({ id: a.id });
    expect(services.reading.getArticle(a.id)?.folderId).toBeUndefined();
  });

  it("waits while it is being translated", async () => {
    const translator = new FakeTranslator();
    const { app, services, clock } = makeApp({ translator });
    const cookie = await login(app);
    const a = services.reading.addToInbox({ title: "Narwhal", body: "Hello narwhal." });
    translator.held = true;
    await app.request(`/api/articles/${a.id}/translate`, { method: "POST", headers: { cookie, "X-Think-Key-Anthropic": "sk-ant-good-1234" } });
    clock.t += 31 * DAY;
    expect(services.feeds.expireInbox()).toBe(0);
    expect(services.reading.getInboxArticle(a.id)).toBeDefined();
    services.translations.cancel(a.id);
    translator.release();
    await services.translations.settled(a.id);
    expect(services.feeds.expireInbox()).toBe(1);
  });

  it("waits while its translation is queued behind two others", async () => {
    const translator = new FakeTranslator();
    const { app, services, clock } = makeApp({ translator });
    const cookie = await login(app);
    const all = ["One", "Two", "Three"].map((t) => services.reading.addToInbox({ title: t, body: `Hello ${t}.` }));
    translator.held = true;
    for (const a of all) await app.request(`/api/articles/${a.id}/translate`, { method: "POST", headers: { cookie, "X-Think-Key-Anthropic": "sk-ant-good-1234" } });
    expect(services.translations.progress(all[2]!.id).state).toBe("queued");
    clock.t += 31 * DAY;
    expect(services.feeds.expireInbox()).toBe(0);
    expect(services.reading.getInboxArticle(all[2]!.id)).toBeDefined();
    for (const a of all) services.translations.cancel(a.id);
    translator.release();
    for (const a of all) await services.translations.settled(a.id);
  });

  it("takes a feed entry's article and leaves the entry out of the inbox", async () => {
    const { db, services, clock } = makeApp({
      feedReader: {
        async discover(url) { return { url, feed: { title: "部落格", items: [{ guid: "g1", url: "https://blog.example/1", title: "一", summary: "", publishedAt: clock.t }] } }; },
        async fetch() { return { status: "unchanged" }; },
        async readTranscript() { return ""; },
        async parseOpml() { return []; },
      },
      pageReader: { async read(url) { return { url, title: "一", markdown: "全文\n" }; } },
    });
    await services.feeds.subscribe("https://blog.example/feed");
    const [entry] = services.feeds.inbox();
    const read = await services.feeds.readItem(entry!.id);
    clock.t += 31 * DAY;
    await services.feeds.refreshAll();
    expect(db.prepare("SELECT 1 FROM articles WHERE id = ?").get(read!.article.id)).toBeUndefined();
    expect(services.feeds.inbox()).toEqual([]);
  });

  it("deletes a skipped entry's article an hour on: the entry is what 全部 lists", async () => {
    const { db, services, clock } = makeApp({
      feedReader: {
        async discover(url) { return { url, feed: { title: "部落格", items: [{ guid: "g1", url: "https://blog.example/1", title: "一", summary: "", publishedAt: clock.t }] } }; },
        async fetch() { return { status: "unchanged" }; },
        async readTranscript() { return ""; },
        async parseOpml() { return []; },
      },
      pageReader: { async read(url) { return { url, title: "一", markdown: "全文\n" }; } },
    });
    await services.feeds.subscribe("https://blog.example/feed");
    const [entry] = services.feeds.inbox();
    const read = await services.feeds.readItem(entry!.id);
    expect(services.feeds.skip(entry!.id)).toBe(true);
    clock.t += 61 * 60_000;
    expect(services.feeds.expireInbox()).toBe(1);
    expect(db.prepare("SELECT 1 FROM articles WHERE id = ?").get(read!.article.id)).toBeUndefined();
    expect(services.feeds.handled("skipped").map((i) => i.id)).toEqual([entry!.id]);
  });

  it("brings a skipped entry back with its article when its address is saved again", async () => {
    const { services, clock } = makeApp({
      feedReader: {
        async discover(url) { return { url, feed: { title: "部落格", items: [{ guid: "g1", url: "https://blog.example/1", title: "一", summary: "", publishedAt: clock.t }] } }; },
        async fetch() { return { status: "unchanged" }; },
        async readTranscript() { return ""; },
        async parseOpml() { return []; },
      },
      pageReader: { async read(url) { return { url, title: "一", markdown: "全文\n" }; } },
    });
    await services.feeds.subscribe("https://blog.example/feed");
    const [entry] = services.feeds.inbox();
    const read = await services.feeds.readItem(entry!.id);
    expect(services.feeds.skip(entry!.id)).toBe(true);
    expect(services.feeds.inbox()).toEqual([]);
    const again = await services.reading.importArticle("https://blog.example/1", undefined, {});
    expect(again).toMatchObject({ existing: true, article: { id: read!.article.id } });
    expect(services.feeds.inbox().map((i) => i.id)).toEqual([entry!.id]);
  });
});

describe("存網址的「全部」", () => {
  const DAY = 86_400_000;
  const ready = async () => {
    const made = makeApp();
    const cookie = await login(made.app);
    const get = async (path: string) => {
      const res = await made.app.request(path, { headers: { cookie } });
      return { status: res.status, body: await res.json() as { id: string; title: string; origin: string; source?: string; handledAt?: number; articleId?: string; articleGone?: true }[] };
    };
    return { ...made, cookie, get };
  };

  it("lists what was sent in and skipped, by the name it was sent under, the latest first", async () => {
    const { services, clock, get } = await ready();
    const a = services.reading.addToInbox({ title: "存的甲", body: "甲" });
    const b = services.reading.sendToInbox({ title: "送的乙", body: "乙", source: "每日新聞" }).article;
    const c = services.reading.addToInbox({ title: "存的丙", body: "丙" });
    services.feeds.skip(a.id);
    clock.t += 1000;
    services.feeds.skip(b.id);
    clock.t += 1000;
    services.feeds.skip(c.id);
    const saved = await get("/api/inbox?state=skipped&source=");
    expect(saved.status).toBe(200);
    expect(saved.body.map((i) => [i.title, i.origin, i.handledAt])).toEqual([["存的丙", "saved", clock.t], ["存的甲", "saved", clock.t - 2000]]);
    expect((await get(`/api/inbox?state=skipped&source=${encodeURIComponent("每日新聞")}`)).body.map((i) => [i.title, i.source])).toEqual([["送的乙", "每日新聞"]]);
    expect((await get("/api/inbox?state=skipped")).body.map((i) => i.title)).toEqual(["存的丙", "送的乙", "存的甲"]);
    // what waits is not dealt with
    expect((await get("/api/inbox?source=")).body).toEqual([]);
  });

  it("lists what was sent in and kept in 文件 for thirty days, with its article; one deleted since says so", async () => {
    const { services, clock, get } = await ready();
    const a = services.reading.addToInbox({ title: "放進去的", body: "甲" });
    const b = services.reading.addToInbox({ title: "後來刪掉的", body: "乙" });
    await services.feeds.keep(a.id, null);
    clock.t += 1000;
    await services.feeds.keep(b.id, null);
    services.reading.deleteArticle(b.id);
    const kept = await get("/api/inbox?state=saved&source=");
    expect(kept.body.map((i) => [i.title, i.articleId, i.articleGone])).toEqual([["後來刪掉的", undefined, true], ["放進去的", a.id, undefined]]);
    expect((await get("/api/inbox?state=saved")).body.map((i) => i.id)).toEqual([b.id, a.id]);
    expect((await get("/api/inbox?state=saved&source=other")).body).toEqual([]);
    // an article made in 文件 was never in the inbox
    services.reading.createArticle({ title: "筆記", body: "x" });
    expect(services.feeds.handled("saved").map((i) => i.id)).toEqual([b.id, a.id]);
    clock.t += 30 * DAY - 500;
    expect(services.feeds.handled("saved", { source: null }).map((i) => i.id)).toEqual([b.id]);
    clock.t += 501;
    expect(services.feeds.handled("saved", { source: null })).toEqual([]);
  });

  it("brings a skipped one back to the inbox with thirty days from now (移回收件匣)", async () => {
    const { app, cookie, services, clock } = await ready();
    const a = services.reading.addToInbox({ title: "略過的", body: "略" });
    services.feeds.skip(a.id);
    clock.t += 10 * DAY;
    const res = await app.request(`/api/inbox/${a.id}/restore`, { method: "POST", headers: { cookie } });
    expect(res.status).toBe(204);
    expect(services.feeds.inbox().map((i) => [i.id, i.fetchedAt])).toEqual([[a.id, clock.t]]);
    expect(services.feeds.handled("skipped")).toEqual([]);
    expect((await app.request(`/api/inbox/${a.id}/restore`, { method: "POST", headers: { cookie } })).status).toBe(409);
  });

  it("is the owner's alone", async () => {
    const { app, services } = await ready();
    const a = services.reading.addToInbox({ title: "略過的", body: "略" });
    services.feeds.skip(a.id);
    for (const path of ["/api/inbox?state=skipped&source=", "/api/inbox?state=saved&source=x"]) {
      const res = await app.request(path);
      expect([res.status, await res.text()]).toEqual([401, JSON.stringify({ error: "unauthorized" })]);
    }
    const res = await app.request(`/api/inbox/${a.id}/restore`, { method: "POST" });
    expect([res.status, await res.text()]).toEqual([401, JSON.stringify({ error: "unauthorized" })]);
  });
});

describe("sending into the inbox", () => {
  const reader = { read: async (url: string) => ({ url, title: "網頁", markdown: "內文\n" }) };
  const clipper = { clip: async () => ({ title: "剪下的", markdown: "剪的內文\n" }) };
  const ready = async () => {
    const made = makeApp({ pageReader: reader, pageClipper: clipper });
    const cookie = await login(made.app);
    const send = (method: string, path: string, body?: unknown) => made.app.request(path, {
      method, headers: { cookie, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { ...made, cookie, send };
  };

  it("puts a page saved by its address without a folder in the inbox, under 存網址; with a folder in 文件", async () => {
    const { send, services } = await ready();
    const held = await (await send("POST", "/api/articles/import", { url: "https://example.com/a" })).json() as { article: { id: string } };
    expect(services.reading.getArticle(held.article.id)).toBeUndefined();
    expect(services.reading.getInboxArticle(held.article.id)).toMatchObject({ title: "網頁" });
    expect(services.feeds.inbox().map((i) => [i.id, i.origin, i.origin === "saved" ? i.source : "-"])).toEqual([[held.article.id, "saved", undefined]]);
    const folder = services.reading.createFolder("收藏");
    const kept = await (await send("POST", "/api/articles/import", { url: "https://example.com/b", folderId: folder.id })).json() as { article: { id: string } };
    expect(services.reading.getArticle(kept.article.id)).toMatchObject({ folderId: folder.id });
  });

  it("keeps one already in the inbox in the folder it is saved to again", async () => {
    const { send, services } = await ready();
    const held = await (await send("POST", "/api/articles/import", { url: "https://example.com/a" })).json() as { article: { id: string } };
    const folder = services.reading.createFolder("收藏");
    const again = await send("POST", "/api/articles/import", { url: "https://example.com/a", folderId: folder.id });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ existing: true, article: { id: held.article.id, folderId: folder.id } });
    expect(services.reading.getArticle(held.article.id)).toMatchObject({ folderId: folder.id });
    expect(services.feeds.inbox()).toEqual([]);
  });

  it("puts a page clipped with the extension in the inbox", async () => {
    const { send, services } = await ready();
    const res = await send("POST", "/api/articles/clip", { url: "https://example.com/c", title: "分頁", html: "<p>x</p>" });
    expect(res.status).toBe(201);
    const { article } = await res.json() as { article: { id: string } };
    expect(services.reading.getInboxArticle(article.id)).toMatchObject({ title: "剪下的" });
  });

  it("takes content of any format: markdown or HTML (cleaned), under the name it is sent with", async () => {
    const { send, services } = await ready();
    const md = await send("POST", "/api/inbox/articles", { title: "今日新聞", body: "# 頭條\n\n內容", source: "每日新聞" });
    expect(md.status).toBe(201);
    const a = (await md.json() as { article: { id: string } }).article;
    expect(services.reading.getInboxArticle(a.id)).toMatchObject({ title: "今日新聞", inboxSource: "每日新聞" });
    const html = await send("POST", "/api/inbox/articles", { body: "<title>HTML 新聞</title><p onclick=x>段落</p><script>bad()</script>", format: "html" });
    expect(html.status).toBe(201);
    const h = services.reading.getInboxArticle((await html.json() as { article: { id: string } }).article.id)!;
    expect(h).toMatchObject({ title: "HTML 新聞", format: "html" });
    expect(h.body).not.toContain("script");
    expect(h.body).not.toContain("onclick");
    expect(services.feeds.sources()).toEqual([{ source: null, unread: 1 }, { source: "每日新聞", unread: 1 }]);
    // the name is cut to 60 characters
    const long = await send("POST", "/api/inbox/articles", { body: "x", source: "名".repeat(80) });
    expect(services.reading.getInboxArticle((await long.json() as { article: { id: string } }).article.id)!.inboxSource).toBe("名".repeat(60));
    for (const bad of [{}, { body: 3 }, { body: "x", format: "pdf" }, { body: "x", key: "" }]) {
      expect((await send("POST", "/api/inbox/articles", bad)).status, JSON.stringify(bad)).toBe(400);
    }
  });

  it("replaces what was sent with the same key while it is in the inbox, and sends a new one once that was kept", async () => {
    const { send, services, clock } = await ready() as Awaited<ReturnType<typeof ready>> & { clock: { t: number } };
    const first = await send("POST", "/api/inbox/articles", { title: "11/24", body: "舊的", key: "news:2026-11-24" });
    const a = (await first.json() as { article: { id: string; version: number } }).article;
    clock.t += 5000;
    const again = await send("POST", "/api/inbox/articles", { title: "11/24", body: "新的", key: "news:2026-11-24" });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ replaced: true, article: { id: a.id, version: a.version + 1, body: "新的" } });
    expect(services.reading.getInboxArticle(a.id)).toMatchObject({ body: "新的", inboxSince: clock.t });
    services.reading.keepArticle(a.id, null);
    const after = await send("POST", "/api/inbox/articles", { title: "11/24", body: "再一次", key: "news:2026-11-24" });
    expect(after.status).toBe(201);
    expect((await after.json() as { article: { id: string } }).article.id).not.toBe(a.id);
    expect(services.reading.getArticle(a.id)).toMatchObject({ body: "新的" });
  });

  it("refuses an address another article was saved from", async () => {
    const { send } = await ready();
    await send("POST", "/api/articles/import", { url: "https://example.com/a" });
    const res = await send("POST", "/api/inbox/articles", { body: "x", sourceUrl: "https://example.com/a" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "already_saved" });
  });

  it("is the owner's alone", async () => {
    const { app } = await ready();
    const res = await app.request("/api/inbox/articles", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: "x" }) });
    expect(res.status).toBe(401);
  });
});
