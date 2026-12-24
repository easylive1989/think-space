import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";

const send = (app: ReturnType<typeof makeApp>["app"], method: string, path: string, cookie?: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.request(path, body === undefined ? { method, headers: { ...headers, ...(cookie ? { cookie } : {}) } } : { method, ...json(body, cookie), headers: { ...json(body, cookie).headers, ...headers } });

/** 2026-12-10 in Taipei, at this hour */
const dec10 = (hour: number, minute = 0) => Date.parse("2026-12-10T00:00:00+08:00") + hour * 3600_000 + minute * 60_000;

async function setup() {
  const ctx = makeApp();
  ctx.clock.t = dec10(0);
  const cookie = await login(ctx.app);
  const view = (kind: string, id: string) => send(ctx.app, "POST", "/api/views", cookie, { kind, id });
  const make = async (day: string) => (await send(ctx.app, "POST", "/api/daily-review", cookie, { day })).json();
  const addBook = (id: string, title: string, fraction: number | null) =>
    ctx.db.prepare(`INSERT INTO books (id, title, format, bytes, sha256, progress, version, created_at, updated_at) VALUES (?, ?, 'pdf', 1, ?, ?, 1, 0, 0)`)
      .run(id, title, id, fraction === null ? null : JSON.stringify({ locator: { kind: "pdf", page: 1, offset: 0 }, fraction }));
  const setProgress = (id: string, fraction: number) =>
    ctx.db.prepare("UPDATE books SET progress = ? WHERE id = ?").run(JSON.stringify({ locator: { kind: "pdf", page: 1, offset: 0 }, fraction }), id);
  return { ...ctx, cookie, view, make, addBook, setProgress };
}

describe("每日回顧", () => {
  it("answers a visitor with the same 401, and a read-only token with 403", async () => {
    const { app, cookie, services } = await setup();
    const a = services.reading.createArticle({ title: "秘密", body: "x" });
    for (const [path, body] of [["/api/views", { kind: "article", id: a.id }], ["/api/views", { kind: "article", id: "nope" }], ["/api/daily-review", { day: "2026-12-10" }]] as const) {
      const res = await send(app, "POST", path, undefined, body);
      expect(res.status, path).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    const { token } = await (await send(app, "POST", "/api/tokens", cookie, { name: "讀", readOnly: true })).json();
    const res = await send(app, "POST", "/api/views", undefined, { kind: "article", id: a.id }, { authorization: `Bearer ${token}` });
    expect(res.status).toBe(403);
    for (const method of ["GET", "PUT"]) {
      const res = await send(app, method, "/api/settings/review", undefined, method === "PUT" ? { enabled: false, hour: 5 } : undefined);
      expect(res.status, method).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    const bearer = { authorization: `Bearer ${token}` };
    expect((await send(app, "GET", "/api/settings/review", undefined, undefined, bearer)).status).toBe(200);
    expect((await send(app, "PUT", "/api/settings/review", undefined, { enabled: false, hour: 5 }, bearer)).status).toBe(403);
  });

  it("keeps the owner's settings: on at 5:00 until changed, a whole hour of the day", async () => {
    const { app, cookie } = await setup();
    const get = async () => (await send(app, "GET", "/api/settings/review", cookie)).json();
    expect(await get()).toEqual({ enabled: true, hour: 5, invite: true });
    const put = (body: unknown) => send(app, "PUT", "/api/settings/review", cookie, body);
    expect(await (await put({ enabled: false, hour: 21 })).json()).toEqual({ enabled: false, hour: 21, invite: true });
    expect(await get()).toEqual({ enabled: false, hour: 21, invite: true });
    for (const bad of [{ enabled: true, hour: 24 }, { enabled: true, hour: 5.5 }, { enabled: "yes", hour: 5 }, { hour: 5 }]) {
      expect((await put(bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(await get()).toEqual({ enabled: false, hour: 21, invite: true });
  });

  it("remembers nothing and makes nothing while reviews are off", async () => {
    const { services, clock, view } = await setup();
    clock.t = dec10(10);
    const a = services.reading.createArticle({ title: "一篇", body: "x", sourceUrl: "https://example.com/1" });
    services.reviews.saveSettings({ enabled: false, hour: 5 });
    expect((await view("article", a.id)).status).toBe(204);
    clock.t = dec10(24 + 9);
    services.reviews.makeDue();
    expect(services.feeds.inbox().filter((i) => i.origin === "saved")).toHaveLength(0);
    services.reviews.saveSettings({ enabled: true, hour: 5 });
    services.reviews.makeDue();
    expect(services.feeds.inbox().filter((i) => i.origin === "saved")).toHaveLength(0); // nothing was remembered
  });

  it("at an evening hour, makes that day's review then, and counts what is opened after it for the next day", async () => {
    const { services, clock, view } = await setup();
    services.reviews.saveSettings({ enabled: true, hour: 21 });
    clock.t = dec10(10);
    const before = services.reading.createArticle({ title: "晚上前", body: "x", sourceUrl: "https://example.com/b" });
    const after = services.reading.createArticle({ title: "晚上後", body: "x", sourceUrl: "https://example.com/a" });
    clock.t = dec10(20, 30);
    await view("article", before.id);
    services.reviews.makeDue(); // 20:30: the 9th's, which had nothing
    expect(services.feeds.inbox().filter((i) => i.origin === "saved")).toHaveLength(0);
    clock.t = dec10(21, 10);
    await view("article", after.id);
    services.reviews.makeDue();
    const saved = services.feeds.inbox().filter((i) => i.origin === "saved");
    expect(saved.map((i) => i.title)).toEqual(["12/10（四）的回顧"]);
    const body = services.reading.getInboxArticle(saved[0]!.article!.id)!.body;
    expect(body).toContain("晚上前");
    expect(body).not.toContain("晚上後");
    clock.t = dec10(24 + 21);
    services.reviews.makeDue();
    const next = services.feeds.inbox().filter((i) => i.origin === "saved" && i.title.startsWith("12/11"));
    expect(services.reading.getInboxArticle(next[0]!.article!.id)!.body).toContain("晚上後");
  });

  it("refuses what is not there, and what is not a view or a day", async () => {
    const { view, app, cookie } = await setup();
    expect((await view("article", "nope")).status).toBe(404);
    expect((await view("folder", "x")).status).toBe(400);
    expect((await send(app, "POST", "/api/daily-review", cookie, { day: "2026-02-30" })).status).toBe(400);
  });

  it("lists what was opened that day once each, where each is now, with the day's highlights and notes", async () => {
    const { services, clock, view, make, addBook, setProgress } = await setup();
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
    const made = await make("2026-12-10");
    expect(made.made).toBe(true);
    const review = services.reading.getInboxArticle(made.articleId)!;
    expect(review).toMatchObject({ title: "12/10（四）的回顧", inboxSource: "每日回顧" });
    expect(review.body).toContain("讀了 4 篇文章、1 本書，開了 1 個白板，畫了 1 條線，寫了 1 篇筆記。");
    expect(review.body.match(/系統思考/g)).toHaveLength(1);
    expect(review.body).toContain(`- [[${doc.id}|系統思考]] · 文件 › 讀書\n`);
    expect(review.body).toContain("## 讀過的文章（2）");
    expect(review.body).toContain("## 收件匣讀過的（2）");
    expect(review.body).toContain(`- [一致性](/inbox/read/${held.id}) · {{orange|還在收件匣，還剩 30 天}}`);
    expect(review.body).toContain(`- [Rust](/inbox/read/${skipped.id}) · {{gray|已略過}}`);
    expect(review.body).toContain(`- [[${kept.id}|SQLite]] · 文件 › 讀書 {{green|已放到文件}}`);
    expect(review.body).toContain("- [[b1|第五項修練]] · 讀到 42%（這天從 31% 開始）");
    expect(review.body).toContain(`- [[${space.id}|循環]] · 系統循環圖`);
    expect(review.body).toContain("> 結構影響行為\n\n— [[");
    expect(review.body).toContain(`- [[${note.id}|讀書會筆記]] · 新增`);
  });

  it("still lists an inbox article read that day once it is deleted after its thirty days, and one skipped since", async () => {
    const { services, clock, view, make } = await setup();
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
    const body = services.reading.getInboxArticle((await make("2026-12-10")).articleId)!.body;
    expect(body).toContain("讀了 3 篇文章。");
    expect(body).toContain("## 收件匣讀過的（3）");
    expect(body).toContain("- [放太久](https://example.com/old) · {{gray|已離開收件匣}}");
    expect(body).toContain(`- [Rust](/inbox/read/${skipped.id}) · {{gray|已略過}}`);
    expect(body).toContain(`- [沒有網址](/inbox/read/${bare.id}) · {{gray|已略過}}`);
    expect(body).not.toContain("沒打開");
  });

  it("counts what was opened by Taipei's day", async () => {
    const { services, clock, view, make } = await setup();
    clock.t = dec10(12);
    const late = services.reading.createArticle({ title: "深夜", body: "x", sourceUrl: "https://example.com/l" });
    const early = services.reading.createArticle({ title: "清晨", body: "x", sourceUrl: "https://example.com/e" });
    clock.t = dec10(23, 59);
    await view("article", late.id);
    clock.t = dec10(24, 1);
    await view("article", early.id);
    clock.t = dec10(30);
    const body = services.reading.getInboxArticle((await make("2026-12-10")).articleId)!.body;
    expect(body).toContain("深夜");
    expect(body).not.toContain("清晨");
  });

  it("makes a day once, nothing for a day with nothing, and never lists a review in another", async () => {
    const { services, clock, view, make } = await setup();
    clock.t = dec10(10);
    const a = services.reading.createArticle({ title: "一篇", body: "x", sourceUrl: "https://example.com/1" });
    expect(await make("2026-12-09")).toEqual({ articleId: null, made: true });
    await view("article", a.id);
    const first = await make("2026-12-10");
    expect(await make("2026-12-10")).toEqual({ articleId: first.articleId, made: false });
    clock.t = dec10(34); // 12/11 10:00
    expect((await view("article", first.articleId)).status).toBe(204);
    services.reading.keepArticle(first.articleId, null);
    expect((await view("article", first.articleId)).status).toBe(204);
    expect(await make("2026-12-11")).toEqual({ articleId: null, made: true });
    expect(services.reading.listArticles().filter((x) => x.title.includes("回顧"))).toHaveLength(1);
  });

  it("is made from 5:00 for yesterday, also when the server was down then", () => {
    const { services, clock } = makeApp();
    clock.t = dec10(10);
    const a = services.reading.createArticle({ title: "一篇", body: "x", sourceUrl: "https://example.com/1" });
    services.reviews.record("article", a.id);
    clock.t = dec10(24 + 4, 59);
    services.reviews.makeDue();
    expect(services.feeds.inbox().filter((i) => i.origin === "saved")).toHaveLength(0);
    clock.t = dec10(24 + 9);
    services.reviews.makeDue();
    services.reviews.makeDue();
    const inbox = services.feeds.inbox().filter((i) => i.origin === "saved");
    expect(inbox.map((i) => i.title)).toEqual(["12/10（四）的回顧"]);
  });
});
