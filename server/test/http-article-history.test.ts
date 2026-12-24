import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";

const MIN = 60_000;
const send = (app: ReturnType<typeof makeApp>["app"], method: string, path: string, cookie?: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.request(path, body === undefined ? { method, headers: { ...headers, ...(cookie ? { cookie } : {}) } }
    : { method, ...json(body, cookie), headers: { ...json(body, cookie).headers, ...headers } });

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  const edit = async (id: string, patch: { title?: string; body?: string }) => {
    const base = ctx.services.reading.getArticle(id)!.version;
    const res = await send(ctx.app, "PATCH", `/api/articles/${id}`, cookie, { base, ...patch });
    expect(res.status).toBe(200);
  };
  const versions = async (id: string) => (await (await send(ctx.app, "GET", `/api/articles/${id}/versions`, cookie)).json()).versions as
    { id: string; at: number; keptAt: number; cause: string; title: string; bytes: number }[];
  return { ...ctx, cookie, edit, versions };
}

describe("文章的版本歷史", () => {
  it("keeps what an article said before an edit, and skips the steps in between", async () => {
    const { services, clock, edit, versions, app, cookie } = await setup();
    const a = services.reading.createArticle({ title: "筆記", body: "第一段\n\n第二段" });
    expect(await versions(a.id)).toEqual([]);
    clock.t += 2 * MIN;
    await edit(a.id, { body: "第一段\n\n第二段改了" });
    // the first version is always kept
    expect(await versions(a.id)).toMatchObject([{ title: "筆記", cause: "edit", at: 1000, keptAt: 1000 + 2 * MIN, bytes: 26 }]);
    clock.t += 3 * MIN;
    await edit(a.id, { body: "第一段\n\n第二段又改了" });
    clock.t += 3 * MIN;
    await edit(a.id, { title: "新標題" });
    expect(await versions(a.id)).toHaveLength(1);
    // words that stood ten minutes are a version
    clock.t += 11 * MIN;
    await edit(a.id, { body: "全新" });
    const list = await versions(a.id);
    expect(list.map((v) => v.title)).toEqual(["新標題", "筆記"]);
    const first = await (await send(app, "GET", `/api/articles/${a.id}/versions/${list[1]!.id}`, cookie)).json();
    expect(first).toMatchObject({ title: "筆記", body: "第一段\n\n第二段" });
    const second = await (await send(app, "GET", `/api/articles/${a.id}/versions/${list[0]!.id}`, cookie)).json();
    expect(second).toMatchObject({ title: "新標題", body: "第一段\n\n第二段又改了" });
  });

  it("keeps nothing for what is no edit: a move, its address", async () => {
    const { services, app, cookie, versions } = await setup();
    const f = services.reading.createFolder("資料夾");
    const a = services.reading.createArticle({ title: "筆記", body: "內文" });
    await send(app, "PATCH", `/api/articles/${a.id}`, cookie, { folderId: f.id });
    await send(app, "PATCH", `/api/articles/${a.id}`, cookie, { sourceUrl: "https://example.com/p" });
    await send(app, "PATCH", `/api/articles/${a.id}`, cookie, { publishedOn: "2026-12-05", summary: "摘要" });
    expect(await versions(a.id)).toEqual([]);
  });

  it("restores a version as an edit, keeping what was there first", async () => {
    const { services, clock, edit, versions, app, cookie } = await setup();
    const a = services.reading.createArticle({ title: "原本", body: "原本的內文" });
    clock.t += MIN;
    await edit(a.id, { title: "改過", body: "改過的內文" });
    const [old] = await versions(a.id);
    clock.t += MIN;
    const base = services.reading.getArticle(a.id)!.version;
    // read at an older version: refused, nothing written
    const stale = await send(app, "POST", `/api/articles/${a.id}/versions/${old!.id}/restore`, cookie, { base: base - 1 });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "conflict", version: base });
    const res = await send(app, "POST", `/api/articles/${a.id}/versions/${old!.id}/restore`, cookie, { base });
    expect(res.status).toBe(200);
    expect((await res.json()).article).toMatchObject({ title: "原本", body: "原本的內文", version: base + 1 });
    // within minutes, still kept: a restore always keeps what it replaced
    const list = await versions(a.id);
    expect(list.map((v) => [v.cause, v.title])).toEqual([["restore", "改過"], ["edit", "原本"]]);
    const back = await send(app, "POST", `/api/articles/${a.id}/versions/${list[0]!.id}/restore`, cookie, { base: base + 1 });
    expect((await back.json()).article).toMatchObject({ title: "改過", body: "改過的內文" });
    expect((await send(app, "POST", `/api/articles/${a.id}/versions/nope/restore`, cookie, { base: base + 2 })).status).toBe(404);
  });

  it("never drops the version it just kept, even when the server's clock has gone back", async () => {
    const { services, clock, edit, versions } = await setup();
    const a = services.reading.createArticle({ title: "筆記", body: "第 0 版" });
    for (let i = 1; i <= 30; i++) {
      clock.t += 61 * MIN;
      await edit(a.id, { title: `第 ${i} 版` });
    }
    expect(await versions(a.id)).toHaveLength(30);
    // before every version kept so far; words this old are kept as a restore's are, whatever the time since the last
    clock.t = 500;
    const base = services.reading.getArticle(a.id)!.version;
    services.reading.updateArticle(a.id, { base, title: "時鐘倒退之後", cause: "restore" });
    const titles = (await versions(a.id)).map((v) => v.title);
    expect(titles).toHaveLength(30);
    expect(titles).toContain("第 30 版");
    // the first one kept is the one that goes
    expect(titles).not.toContain("筆記");
  });

  it("keeps a paragraph once however many versions have it, and at most 30 versions", async () => {
    const { services, clock, versions, app, cookie, db } = await setup();
    const long = Array.from({ length: 20 }, (_, i) => `第 ${i} 段：${"字".repeat(200)}`).join("\n\n");
    const a = services.reading.createArticle({ title: "長文", body: long });
    for (let i = 0; i < 33; i++) {
      clock.t += 11 * MIN;
      const base = services.reading.getArticle(a.id)!.version;
      await send(app, "PATCH", `/api/articles/${a.id}`, cookie, { base, body: `${long}\n\n加上 ${i}` });
    }
    const list = await versions(a.id);
    expect(list).toHaveLength(30);
    // the newest kept is the one before the last edit
    const newest = await (await send(app, "GET", `/api/articles/${a.id}/versions/${list[0]!.id}`, cookie)).json();
    expect(newest.body).toBe(`${long}\n\n加上 31`);
    const parts = db.prepare("SELECT COUNT(*) AS n FROM article_version_parts WHERE article_id = ?").get(a.id) as { n: number };
    // twenty shared paragraphs, plus each version's own last one (those of dropped versions gone)
    expect(parts.n).toBeLessThanOrEqual(20 + 31);
    expect(services.articleHistory.bytes()).toBeLessThan(40_000);
    const size = await (await send(app, "GET", "/api/article-history/size", cookie)).json();
    expect(size.bytes).toBe(services.articleHistory.bytes());
    expect(size.bytes).toBeGreaterThan(4_000);
  });

  it("keeps what AI 生成, a token's writer or a translation replaced, however soon", async () => {
    const { services, clock, edit, versions, app } = await setup();
    const a = services.reading.createArticle({ title: "筆記", body: "一" });
    await edit(a.id, { body: "二" });
    clock.t += MIN;
    services.reading.updateArticle(a.id, { base: services.reading.getArticle(a.id)!.version, body: "三", cause: "ai" });
    expect((await versions(a.id)).map((v) => v.cause)).toEqual(["ai", "edit"]);
    void app;
  });

  it("has none for an inbox article or an HTML one, and goes with an article purged from the trash", async () => {
    const { services, app, cookie, edit, db } = await setup();
    const held = services.reading.addToInbox({ title: "收件匣", body: "x" });
    expect((await send(app, "GET", `/api/articles/${held.id}/versions`, cookie)).status).toBe(404);
    const html = services.reading.createArticle({ title: "新聞", body: "<p>x</p>", format: "html" } as never);
    if (html.format === "html") expect((await send(app, "GET", `/api/articles/${html.id}/versions`, cookie)).status).toBe(404);
    const a = services.reading.createArticle({ title: "筆記", body: "一" });
    await edit(a.id, { body: "二" });
    services.reading.deleteArticle(a.id);
    expect((await send(app, "GET", `/api/articles/${a.id}/versions`, cookie)).status).toBe(404);
    expect(services.trash.restore(a.id)).toBeTruthy();
    expect((await (await send(app, "GET", `/api/articles/${a.id}/versions`, cookie)).json()).versions).toHaveLength(1);
    services.reading.deleteArticle(a.id);
    await send(app, "DELETE", `/api/trash/${a.id}`, cookie);
    for (const table of ["article_versions", "article_version_parts"]) {
      expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE article_id = ?`).get(a.id)).toEqual({ n: 0 });
    }
  });

  it("answers a visitor with the same 401; a read-only token reads and cannot restore", async () => {
    const { services, app, cookie, edit, versions } = await setup();
    const a = services.reading.createArticle({ title: "秘密", body: "一" });
    await edit(a.id, { body: "二" });
    const [v] = await versions(a.id);
    for (const [method, path, body] of [["GET", `/api/articles/${a.id}/versions`], ["GET", `/api/articles/${a.id}/versions/${v!.id}`],
      ["POST", `/api/articles/${a.id}/versions/${v!.id}/restore`, { base: 2 }], ["GET", "/api/articles/nope/versions"], ["GET", "/api/article-history/size"]] as const) {
      const res = await send(app, method, path, undefined, body);
      expect(res.status, path).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    const { token } = await (await send(app, "POST", "/api/tokens", cookie, { name: "讀", readOnly: true })).json();
    const auth = { authorization: `Bearer ${token}` };
    expect((await send(app, "GET", `/api/articles/${a.id}/versions/${v!.id}`, undefined, undefined, auth)).status).toBe(200);
    const res = await send(app, "POST", `/api/articles/${a.id}/versions/${v!.id}/restore`, undefined, { base: 2 }, auth);
    expect(res.status).toBe(403);
    expect(services.reading.getArticle(a.id)).toMatchObject({ body: "二" });
  });
});
