import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";
import { dayBounds } from "../src/domain/day-activity";
import { createSqliteDayActivityStore } from "../src/infrastructure/sqlite/day-activity-store";

const send = (app: ReturnType<typeof makeApp>["app"], method: string, path: string, cookie?: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.request(path, body === undefined ? { method, headers: { ...headers, ...(cookie ? { cookie } : {}) } } : { method, ...json(body, cookie), headers: { ...json(body, cookie).headers, ...headers } });

/** 2026-12-10 in Taipei, at this hour */
const dec10 = (hour: number, minute = 0) => Date.parse("2026-12-10T00:00:00+08:00") + hour * 3600_000 + minute * 60_000;

async function setup() {
  const ctx = makeApp();
  ctx.clock.t = dec10(0);
  const cookie = await login(ctx.app);
  /** what a page says of it as it is read */
  const say = (kind: string, id: string, said: object = {}) => send(ctx.app, "POST", "/api/views", cookie, { kind, id, ...said });
  /** opened, and read (a book: from its first page on) */
  const view = async (kind: string, id: string) => {
    if (kind === "book") await say(kind, id, { seconds: 2, reach: 0 });
    return say(kind, id, { seconds: 100, reach: 1 });
  };
  /** what that day had, as the AI going over it reads it */
  const had = (day: string) => createSqliteDayActivityStore(ctx.db).activity(day, dayBounds(day), ctx.clock.t);
  const addBook = (id: string, title: string, fraction: number | null) =>
    ctx.db.prepare(`INSERT INTO books (id, title, format, bytes, sha256, progress, version, created_at, updated_at) VALUES (?, ?, 'pdf', 1, ?, ?, 1, 0, 0)`)
      .run(id, title, id, fraction === null ? null : JSON.stringify({ locator: { kind: "pdf", page: 1, offset: 0 }, fraction }));
  const setProgress = (id: string, fraction: number) =>
    ctx.db.prepare("UPDATE books SET progress = ? WHERE id = ?").run(JSON.stringify({ locator: { kind: "pdf", page: 1, offset: 0 }, fraction }), id);
  return { ...ctx, cookie, say, view, had, addBook, setProgress };
}

describe("what the owner opened each day", () => {
  it("answers a visitor with the same 401, and a read-only token with 403", async () => {
    const { app, cookie, services } = await setup();
    const a = services.reading.createArticle({ title: "秘密", body: "x" });
    for (const [path, body] of [["/api/views", { kind: "article", id: a.id }], ["/api/views", { kind: "article", id: "nope" }]] as const) {
      const res = await send(app, "POST", path, undefined, body);
      expect(res.status, path).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    const { token } = await (await send(app, "POST", "/api/tokens", cookie, { name: "讀", readOnly: true })).json();
    const res = await send(app, "POST", "/api/views", undefined, { kind: "article", id: a.id }, { authorization: `Bearer ${token}` });
    expect(res.status).toBe(403);
    for (const method of ["GET", "PUT"]) {
      const res = await send(app, method, "/api/settings/review", undefined, method === "PUT" ? { invite: false } : undefined);
      expect(res.status, method).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    const bearer = { authorization: `Bearer ${token}` };
    expect((await send(app, "GET", "/api/settings/review", undefined, undefined, bearer)).status).toBe(200);
    expect((await send(app, "PUT", "/api/settings/review", undefined, { invite: false }, bearer)).status).toBe(403);
  });

  it("keeps the owner's setting: asked until turned off, and off when the daily review was", async () => {
    const { app, cookie, db } = await setup();
    const get = async () => (await send(app, "GET", "/api/settings/review", cookie)).json();
    expect(await get()).toEqual({ invite: true });
    const put = (body: unknown) => send(app, "PUT", "/api/settings/review", cookie, body);
    expect(await (await put({ invite: false })).json()).toEqual({ invite: false });
    expect(await get()).toEqual({ invite: false });
    for (const bad of [{}, { invite: "yes" }]) expect((await put(bad)).status, JSON.stringify(bad)).toBe(400);
    // as it was saved before 2026-12-25, when a review was made every morning
    const saved = async (value: unknown) => {
      db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('review.settings', ?)").run(JSON.stringify(value));
      return (await get()).invite;
    };
    expect(await saved({ enabled: true, hour: 21 })).toBe(true);
    expect(await saved({ enabled: true, hour: 5, invite: true })).toBe(true);
    expect(await saved({ enabled: true, hour: 5, invite: false })).toBe(false);
    expect(await saved({ enabled: false, hour: 5, invite: true })).toBe(false);
  });

  it("remembers nothing while the asking is off", async () => {
    const { services, clock, view, had } = await setup();
    clock.t = dec10(10);
    const a = services.reading.createArticle({ title: "一篇", body: "x", sourceUrl: "https://example.com/1" });
    services.dayViews.saveSettings({ invite: false });
    expect((await view("article", a.id)).status).toBe(204);
    expect(had("2026-12-10").articles).toEqual([]);
    services.dayViews.saveSettings({ invite: true });
    expect((await view("article", a.id)).status).toBe(204);
    expect(had("2026-12-10").articles.map((x) => x.id)).toEqual([a.id]);
  });

  it("forgets what was opened after sixty days, also while the asking is off", async () => {
    const { services, clock, view, had } = await setup();
    clock.t = dec10(10);
    const a = services.reading.createArticle({ title: "一篇", body: "x", sourceUrl: "https://example.com/1" });
    await view("article", a.id);
    services.dayViews.saveSettings({ invite: false });
    clock.t = dec10(60 * 24 + 10);
    services.dayViews.forgetOld();
    expect(had("2026-12-10").articles).toHaveLength(1);
    clock.t = dec10(61 * 24 + 10);
    services.dayViews.forgetOld();
    expect(had("2026-12-10").articles).toEqual([]);
  });

  it("refuses what is not there, and what is not a view", async () => {
    const { view } = await setup();
    expect((await view("article", "nope")).status).toBe(404);
    expect((await view("folder", "x")).status).toBe(400);
  });

  it("lists what was opened that day once each, where each is now, with the day's highlights and notes", async () => {
    const { services, clock, view, had, addBook, setProgress } = await setup();
    clock.t = dec10(8);
    const folder = services.reading.createFolder("讀書");
    const doc = services.reading.createArticle({ title: "系統思考", body: "x", folderId: folder.id, sourceUrl: "https://example.com/a" });
    const held = services.reading.sendToInbox({ title: "一致性", body: "x", source: "測試" }).article;
    const skipped = services.reading.sendToInbox({ title: "Rust", body: "x", source: "測試" }).article;
    const kept = services.reading.sendToInbox({ title: "SQLite", body: "x", source: "測試" }).article;
    addBook("b1", "第五項修練", 0.31);
    const space = services.spaces.create("循環", "loops");
    clock.t = dec10(9);
    for (const [kind, id] of [["article", doc.id], ["article", held.id], ["article", doc.id], ["article", skipped.id], ["article", kept.id], ["book", "b1"], ["space", space.id]]) {
      expect((await view(kind!, id!)).status).toBe(204);
    }
    services.feeds.skip(skipped.id);
    services.reading.keepArticle(kept.id, folder.id);
    setProgress("b1", 0.42);
    services.highlights.create({ quote: "結構影響行為", color: "yellow", source: "手抄" });
    const note = services.reading.createArticle({ title: "讀書會筆記", body: "x" });

    clock.t = dec10(23, 59);
    const day = had("2026-12-10");
    expect(day.articles).toEqual([
      { id: doc.id, title: "系統思考", place: { kind: "docs", folderPath: "讀書", kept: false } },
      { id: held.id, title: "一致性", place: { kind: "inbox", skipped: false, daysLeft: 30 } },
      { id: skipped.id, title: "Rust", place: { kind: "inbox", skipped: true, daysLeft: 30 } },
      { id: kept.id, title: "SQLite", place: { kind: "docs", folderPath: "讀書", kept: true } },
    ]);
    expect(day.books).toEqual([{ id: "b1", title: "第五項修練", percent: 42, fromPercent: 31 }]);
    expect(day.spaces).toEqual([{ id: space.id, name: "循環", kind: "loops" }]);
    expect(day.highlights.map((h) => h.quote)).toEqual(["結構影響行為"]);
    expect(day.notes).toEqual([{ id: note.id, title: "讀書會筆記", made: true }]);
  });

  it("still lists an inbox article read that day once it is deleted after its thirty days, and one skipped since", async () => {
    const { services, clock, view, had } = await setup();
    clock.t = Date.parse("2026-11-10T09:00:00+08:00");
    const old = services.reading.sendToInbox({ title: "放太久", body: "x", source: "測試", sourceUrl: "https://example.com/old" }).article;
    clock.t = dec10(9);
    const skipped = services.reading.sendToInbox({ title: "Rust", body: "x", source: "測試", sourceUrl: "https://example.com/rust" }).article;
    const bare = services.reading.sendToInbox({ title: "沒有網址", body: "x", source: "測試" }).article;
    const never = services.reading.sendToInbox({ title: "沒打開", body: "x", source: "測試" }).article;
    for (const id of [old.id, skipped.id, bare.id]) expect((await view("article", id)).status).toBe(204);
    services.feeds.skip(skipped.id);
    services.feeds.skip(bare.id);
    services.feeds.skip(never.id);
    clock.t = dec10(11);
    // a skipped one sent in waits thirty days from its skip (存網址的「全部」lists it)
    expect(services.feeds.expireInbox()).toBe(1);
    expect(services.reading.getInboxArticle(old.id)).toBeUndefined();

    clock.t = dec10(29);
    expect(had("2026-12-10").articles.map((x) => [x.title, x.place])).toEqual([
      ["放太久", { kind: "gone", skipped: false, url: "https://example.com/old" }],
      ["Rust", expect.objectContaining({ kind: "inbox", skipped: true })],
      ["沒有網址", expect.objectContaining({ kind: "inbox", skipped: true })],
    ]);
  });

  it("leaves out what was only opened, and adds up what was read in several goes that day", async () => {
    const { services, clock, say, had, addBook } = await setup();
    clock.t = dec10(9);
    const make = (title: string) => services.reading.createArticle({ title, body: "字".repeat(1000), sourceUrl: "https://example.com/x" }).id;
    const [glanced, unscrolled, parts, before] = [make("瞄一眼"), make("沒往下捲"), make("分兩次"), make("昨天看一半")];
    const [looked, edited] = [services.spaces.create("瞄一眼的").id, services.spaces.create("改過的").id];
    addBook("b1", "沒翻頁", 0.3);
    addBook("b2", "往後讀", 0.3);
    addBook("b3", "慢慢打開", 0.3);
    await say("article", before, { seconds: 40, reach: 1 });
    clock.t = dec10(24 + 9);
    await say("article", before, { seconds: 10, reach: 1 });
    await say("article", glanced);
    await say("article", glanced, { seconds: 3, reach: 1 });
    await say("article", unscrolled, { seconds: 120, reach: 0.3 });
    await say("article", parts, { seconds: 30, reach: 0.5 });
    expect(had("2026-12-11").articles).toEqual([]);
    clock.t = dec10(24 + 20);
    await say("article", parts, { seconds: 30, reach: 0.9 });
    await say("book", "b1", { seconds: 120, reach: 0.3 });
    await say("book", "b2", { seconds: 30, reach: 0.3 });
    await say("book", "b2", { seconds: 30, reach: 0.32 });
    // its pages were on the screen only after it was first said
    await say("book", "b3", { seconds: 2 });
    await say("book", "b3", { seconds: 60, from: 0.3, reach: 0.32 });
    await say("space", looked, { seconds: 5 });
    await say("space", edited, { seconds: 5, edited: true });
    const day = had("2026-12-11");
    expect(day.articles.map((a) => a.title)).toEqual(["分兩次"]);
    expect(day.books.map((b) => b.id)).toEqual(["b2", "b3"]);
    expect(day.spaces.map((s) => s.id)).toEqual([edited]);
    // once read, it stays read
    await say("article", parts, { seconds: 1, reach: 0 });
    expect(had("2026-12-11").articles).toHaveLength(1);
  });

  it("counts what was highlighted that day, however short it was open", async () => {
    const { services, clock, say, had } = await setup();
    clock.t = dec10(9);
    const a = services.reading.createArticle({ title: "畫了一條", body: "慢慢讀".repeat(500), sourceUrl: "https://example.com/x" });
    await say("article", a.id, { seconds: 2, reach: 0.1 });
    services.highlights.create({ quote: "慢慢讀", doc: { kind: "article", id: a.id }, locator: { kind: "article", start: 0, prefix: "", suffix: "" } });
    expect(had("2026-12-10").articles.map((x) => x.id)).toEqual([a.id]);
    // opened again the next day: that highlight was not made then
    clock.t = dec10(24 + 9);
    await say("article", a.id, { seconds: 2, reach: 0.1 });
    expect(had("2026-12-11").articles).toEqual([]);
  });

  it("counts what was opened before how long was kept, also when only opened again that day", async () => {
    const { services, clock, db, say, had } = await setup();
    clock.t = dec10(9);
    const a = services.reading.createArticle({ title: "以前的", body: "x", sourceUrl: "https://example.com/x" });
    db.prepare("INSERT INTO day_views (day, kind, subject, at) VALUES ('2026-12-10', 'article', ?, ?)").run(a.id, clock.t);
    expect(had("2026-12-10").articles).toHaveLength(1);
    await say("article", a.id, { seconds: 1, reach: 0 });
    expect(had("2026-12-10").articles).toHaveLength(1);
  });

  it("refuses how long and how far that cannot be", async () => {
    const { services, say } = await setup();
    const a = services.reading.createArticle({ title: "一篇", body: "x" });
    for (const bad of [{ seconds: -1 }, { seconds: 121 }, { reach: 1.1 }, { reach: "all" }, { from: 2 }, { length: 0 }, { edited: 1 }]) {
      expect((await say("article", a.id, bad)).status, JSON.stringify(bad)).toBe(400);
    }
  });

  it("counts what was opened by Taipei's day", async () => {
    const { services, clock, view, had } = await setup();
    clock.t = dec10(12);
    const late = services.reading.createArticle({ title: "深夜", body: "x", sourceUrl: "https://example.com/l" });
    const early = services.reading.createArticle({ title: "清晨", body: "x", sourceUrl: "https://example.com/e" });
    clock.t = dec10(23, 59);
    await view("article", late.id);
    clock.t = dec10(24, 1);
    await view("article", early.id);
    clock.t = dec10(30);
    expect(had("2026-12-10").articles.map((x) => x.title)).toEqual(["深夜"]);
    expect(had("2026-12-11").articles.map((x) => x.title)).toEqual(["清晨"]);
  });

  it("puts nothing in the inbox, and does not list a review written there before 2026-12-25", async () => {
    const { services, clock, db, view, had } = await setup();
    clock.t = dec10(10);
    const review = services.reading.sendToInbox({ title: "12/9（三）的回顧", body: "x", source: "每日回顧" }).article;
    db.prepare("INSERT INTO daily_reviews (day, article_id, made_at) VALUES ('2026-12-09', ?, ?)").run(review.id, clock.t);
    expect((await view("article", review.id)).status).toBe(204);
    services.reading.keepArticle(review.id, null);
    services.reading.updateArticle(review.id, { base: services.reading.readArticle(review.id)!.version, body: "改過" });
    expect((await view("article", review.id)).status).toBe(204);
    const a = services.reading.createArticle({ title: "一篇", body: "x", sourceUrl: "https://example.com/1" });
    await view("article", a.id);
    const day = had("2026-12-10");
    expect(day.articles.map((x) => x.id)).toEqual([a.id]);
    expect(day.notes).toEqual([]);
    clock.t = dec10(24 + 9);
    services.dayViews.forgetOld();
    expect(services.feeds.inbox()).toEqual([]);
  });
});
