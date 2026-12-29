import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { makeApp, login, json, liveElements } from "./helpers";
import { settleTrash } from "../src/db/schema";
import { fileIdsIn } from "../src/domain/trash";

const DAY = 24 * 3600_000;
const png = (color: string) => sharp({ create: { width: 40, height: 30, channels: 3, background: color } }).png().toBuffer();
const send = (app: ReturnType<typeof makeApp>["app"], method: string, path: string, cookie?: string, body?: unknown) =>
  app.request(path, body === undefined ? { method, headers: cookie ? { cookie } : {} } : { method, ...json(body, cookie) });
const sticky = (id: string, text = "重點") => ({ id, kind: "sticky", text, data: { type: "embeddable", x: 0 } });

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  const upload = async (color: string) => {
    const res = await ctx.app.request("/api/files", { method: "POST", headers: { "content-type": "image/png", cookie }, body: await png(color) });
    return (await res.json()).id as string;
  };
  return { ...ctx, cookie, upload };
}

describe("trash", () => {
  it("never deletes the box of cards put on no board: to every API it is not there", async () => {
    const { app, services, cookie, db } = await setup();
    db.prepare("INSERT INTO spaces (id, name, kind, is_public, created_at, updated_at) VALUES ('box', '卡片', 'cards', 0, 1, 1)").run();
    expect((await send(app, "DELETE", "/api/spaces/box", cookie)).status).toBe(404);
    expect(services.trash.list().items).toEqual([]);
    expect(db.prepare("SELECT deleted FROM spaces WHERE id = 'box'").pluck().get()).toBe(0);
  });

  it("keeps a file named in any column that may name one, once the article that showed it goes for good", async () => {
    const { services, upload, db } = await setup();
    const file = await upload("#123456");
    const brief = await upload("#654321");
    const only = await upload("#abcdef");
    const gone = services.reading.createArticle({ title: "刪掉的", body: [file, brief, only].map((id) => `![](/api/files/${id}/display)`).join("\n\n") });
    const other = services.reading.createArticle({ title: "留著的", body: "x" });
    db.prepare("UPDATE articles SET summary = ? WHERE id = ?").run(`![](/api/files/${file}/display)`, other.id);
    db.prepare("UPDATE articles SET brief = ? WHERE id = ?").run(`![](/api/files/${brief}/display)`, other.id);
    services.reading.deleteArticle(gone.id);
    services.trash.purge(gone.id);
    expect([file, brief, only].map((id) => db.prepare("SELECT 1 FROM files WHERE id = ?").pluck().get(id))).toEqual([1, 1, undefined]);
  });

  it("answers a visitor with the same 401, whatever is in it", async () => {
    const { app, services } = await setup();
    const a = services.reading.createArticle({ title: "秘密", body: "x" });
    services.reading.deleteArticle(a.id);
    const bodies = new Set<string>();
    for (const [method, path] of [["GET", "/api/trash"], ["GET", "/api/trash/size"], ["POST", `/api/trash/${a.id}/restore`], ["POST", "/api/trash/nope/restore"],
      ["DELETE", `/api/trash/${a.id}`], ["DELETE", "/api/trash/nope"], ["DELETE", "/api/trash"], ["GET", `/api/articles/${a.id}`]] as const) {
      const res = await send(app, method, path);
      expect(res.status, `${method} ${path}`).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    expect(services.trash.list().items).toHaveLength(1);
  });

  it("lists deleted articles and spaces, newest first, with where they were and when they go", async () => {
    const { app, services, cookie, clock } = await setup();
    const folder = services.reading.createFolder("讀書筆記");
    const sub = services.reading.createFolder("心理學", folder.id);
    const a = services.reading.createArticle({ title: "原子習慣", body: "x", folderId: sub.id });
    const group = services.groups.create("學習");
    const s = services.spaces.create("系統思考", "mindmap");
    services.spaces.update(s.id, { groupId: group.id });
    services.reading.deleteArticle(a.id);
    clock.t += 1000;
    services.spaces.delete(s.id);
    const view = await (await send(app, "GET", "/api/trash", cookie)).json();
    expect(view.days).toBe(30);
    expect(view.items).toEqual([
      { kind: "space", id: s.id, title: "系統思考", boardKind: "mindmap", place: "學習", deletedAt: 2000, expiresAt: 2000 + 30 * DAY },
      { kind: "article", id: a.id, title: "原子習慣", place: "讀書筆記 / 心理學", deletedAt: 1000, expiresAt: 1000 + 30 * DAY },
    ]);
    expect(view.bytes).toBeGreaterThan(0);
    expect(await (await send(app, "GET", "/api/trash/size", cookie)).json()).toEqual({ count: 2, bytes: view.bytes });
  });

  it("brings an article back where it was: its folder, search, mentions and what mentions it", async () => {
    const { app, services, cookie } = await setup();
    const folder = services.reading.createFolder("筆記");
    const a = services.reading.createArticle({ title: "被提到的", body: "獨特的字眼", folderId: folder.id });
    const b = services.reading.createArticle({ title: "提到它的", body: `見 [[${a.id}|被提到的]]` });
    services.reading.deleteArticle(a.id);
    const gone = await send(app, "GET", `/api/articles/${a.id}`, cookie);
    expect(gone.status).toBe(404);
    expect(await gone.json()).toEqual({ error: "not_found", trash: { kind: "article", deletedAt: 1000, expiresAt: 1000 + 30 * DAY } });
    expect((await (await send(app, "GET", `/api/search?q=${encodeURIComponent("獨特的字眼")}`, cookie)).json()).articles ?? []).toHaveLength(0);

    const res = await send(app, "POST", `/api/trash/${a.id}/restore`, cookie);
    expect(await res.json()).toEqual({ item: { kind: "article", id: a.id } });
    expect(services.reading.getArticle(a.id)).toMatchObject({ folderId: folder.id, body: "獨特的字眼" });
    const found = await (await send(app, "GET", `/api/search?q=${encodeURIComponent("獨特的字眼")}`, cookie)).json();
    expect(found.articles.map((x: { article: { id: string } }) => x.article.id)).toEqual([a.id]);
    const relations = await (await send(app, "GET", `/api/articles/${a.id}/relations`, cookie)).json();
    expect(JSON.stringify(relations)).toContain(b.id);
    expect(services.trash.list().items).toEqual([]);
    expect((await send(app, "POST", `/api/trash/${a.id}/restore`, cookie)).status).toBe(404);
  });

  it("brings back the folders of an article whose folder was deleted too", async () => {
    const { services } = await setup();
    const top = services.reading.createFolder("讀書");
    const folder = services.reading.createFolder("暫時", top.id);
    const a = services.reading.createArticle({ title: "a", body: "x", folderId: folder.id });
    const b = services.reading.createArticle({ title: "b", body: "y", folderId: folder.id });
    services.reading.deleteFolder(top.id, true);
    expect(services.reading.folders()).toEqual([]);
    const item = services.trash.list().items.find((i) => i.id === a.id);
    expect(item).toMatchObject({ place: "讀書 / 暫時" });
    expect(item).not.toHaveProperty("placeGone");
    services.trash.restore(a.id);
    expect(services.reading.getArticle(a.id)?.folderId).toBe(folder.id);
    expect(services.reading.folders().map((f) => f.id).sort()).toEqual([top.id, folder.id].sort());
    // the other one goes back into the same folder, not a second one
    services.trash.restore(b.id);
    expect(services.reading.folders()).toHaveLength(2);
    expect(services.reading.getArticle(b.id)?.folderId).toBe(folder.id);
  });

  it("deletes a folder with what is in it over HTTP only when asked", async () => {
    const { app, services, cookie } = await setup();
    const folder = services.reading.createFolder("暫時");
    const a = services.reading.createArticle({ title: "a", body: "x", folderId: folder.id });
    expect((await send(app, "DELETE", `/api/folders/${folder.id}`, cookie)).status).toBe(409);
    expect((await send(app, "DELETE", `/api/folders/${folder.id}?withContents=1`, cookie)).status).toBe(204);
    expect(services.reading.folders()).toEqual([]);
    expect(services.trash.list().items.map((i) => i.id)).toEqual([a.id]);
  });

  it("brings a space back with what went with it, not what was deleted on it before", async () => {
    const { app, services, cookie, clock } = await setup();
    const s = services.spaces.create("白板");
    await send(app, "PUT", `/api/spaces/${s.id}/elements`, cookie, { upserts: [sticky("e1", "留著"), sticky("e2", "早就刪了")], deletes: [] });
    clock.t += 1000;
    await send(app, "PUT", `/api/spaces/${s.id}/elements`, cookie, { upserts: [], deletes: ["e2"] });
    clock.t += 1000;
    services.spaces.delete(s.id);
    const gone = await send(app, "GET", `/api/spaces/${s.id}/elements`, cookie);
    expect(await gone.json()).toEqual({ error: "not_found", trash: { kind: "space", deletedAt: 3000, expiresAt: 3000 + 30 * DAY } });
    services.trash.restore(s.id);
    expect(liveElements(services, s.id).map((e) => e.id)).toEqual(["e1"]);
    const found = await (await send(app, "GET", `/api/search?q=${encodeURIComponent("留著")}`, cookie)).json();
    expect(JSON.stringify(found)).toContain("e1");
  });

  it("does not bring back a shared card deleted from every board meanwhile", async () => {
    const { app, services, cookie } = await setup();
    const x = services.spaces.create("X");
    const y = services.spaces.create("Y");
    await send(app, "PUT", `/api/spaces/${x.id}/elements`, cookie, { upserts: [sticky("s1", "共用的")], deletes: [] });
    expect((await send(app, "POST", `/api/spaces/${y.id}/cards`, cookie, { from: "s1" })).ok).toBe(true);
    const copy = liveElements(services, y.id).find((e) => e.text === "共用的")!;
    services.spaces.delete(x.id);
    expect((await send(app, "DELETE", `/api/cards/${copy.id}?base=${copy.version}`, cookie)).ok).toBe(true);
    services.trash.restore(x.id);
    expect(liveElements(services, x.id)).toEqual([]);
  });

  it("removes for good what is asked, and the files only it used", async () => {
    const { app, services, cookie, upload, filesDir, files } = await setup();
    const mine = await upload("#c84");
    const shared = await upload("#48c");
    const a = services.reading.createArticle({ title: "要刪的", body: `![](/api/files/${mine}/display) ![](/api/files/${shared}/display)` });
    services.reading.createArticle({ title: "還在的", body: `![](/api/files/${shared}/display)` });
    const b = services.reading.createArticle({ title: "提到它", body: `見 [[${a.id}|要刪的]]` });
    services.reading.deleteArticle(a.id);
    // its words and the image only it shows; not the one another article shows too
    const words = Buffer.byteLength("要刪的") + Buffer.byteLength(`![](/api/files/${mine}/display) ![](/api/files/${shared}/display)`);
    expect(services.trash.size().bytes).toBe(words + files.meta(mine)!.bytes);

    expect(await (await send(app, "DELETE", `/api/trash/${a.id}`, cookie)).json()).toEqual({ purged: 1 });
    expect(services.trash.list().items).toEqual([]);
    expect((await send(app, "GET", `/api/files/${mine}/display`, cookie)).status).toBe(404);
    expect((await send(app, "GET", `/api/files/${shared}/display`, cookie)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(existsSync(join(filesDir, `${mine}.display.webp`))).toBe(false);
    expect(existsSync(join(filesDir, `${shared}.display.webp`))).toBe(true);
    const lookup = await (await send(app, "GET", `/api/elements/lookup?ids=${a.id}`, cookie)).json();
    expect(JSON.stringify(lookup)).not.toContain("要刪的");
    expect(services.reading.getArticle(b.id)).toBeDefined();
    expect((await send(app, "DELETE", `/api/trash/${a.id}`, cookie)).status).toBe(404);
  });

  it("removes a space with its elements; an image on it stays while another space shows it", async () => {
    const { app, services, cookie, upload } = await setup();
    const img = await upload("#8c4");
    const image = (id: string) => ({ id, kind: "image", text: "", data: { type: "image", fileId: img, x: 0 } });
    const s = services.spaces.create("要刪的");
    const t = services.spaces.create("還在的");
    await send(app, "PUT", `/api/spaces/${s.id}/elements`, cookie, { upserts: [image("i1")], deletes: [] });
    await send(app, "PUT", `/api/spaces/${t.id}/elements`, cookie, { upserts: [image("i2")], deletes: [] });
    services.spaces.delete(s.id);
    expect(await (await send(app, "DELETE", "/api/trash", cookie)).json()).toEqual({ purged: 1 });
    expect(services.trash.list().items).toEqual([]);
    expect((await send(app, "GET", `/api/files/${img}/display`, cookie)).status).toBe(200);
    services.spaces.delete(t.id);
    services.trash.empty();
    expect((await send(app, "GET", `/api/files/${img}/display`, cookie)).status).toBe(404);
  });

  it("removes for good what has been in it for 30 days", async () => {
    const { services, clock } = await setup();
    const old = services.reading.createArticle({ title: "舊的", body: "x" });
    services.reading.deleteArticle(old.id);
    clock.t += 20 * DAY;
    const recent = services.spaces.create("新的");
    services.spaces.delete(recent.id);
    clock.t += 10 * DAY + 1;
    expect(services.trash.expire()).toBe(1);
    expect(services.trash.list().items.map((i) => i.id)).toEqual([recent.id]);
  });

  it("never lists nor restores what is past its 30 days, though the hourly run has not come yet", async () => {
    const { services, clock } = await setup();
    const old = services.reading.createArticle({ title: "舊的", body: "x" });
    services.reading.deleteArticle(old.id);
    clock.t += 30 * DAY + 1;
    expect(services.trash.restore(old.id)).toBeUndefined();
    expect(services.trash.list().items).toEqual([]);
    expect(services.reading.getArticle(old.id)).toBeUndefined();
  });

  it("dates what was deleted before the trash from when it came, and finds what went with a space", async () => {
    const { db, services, clock } = await setup();
    const a = services.reading.createArticle({ title: "a", body: "x" });
    const s = services.spaces.create("s");
    services.reading.deleteArticle(a.id);
    services.spaces.delete(s.id);
    // as an older release left them
    db.prepare("UPDATE articles SET deleted_at = NULL").run();
    db.prepare("UPDATE spaces SET deleted_at = NULL").run();
    clock.t = 5 * DAY;
    settleTrash(db, clock.t);
    expect(services.trash.list().items.map((i) => i.deletedAt)).toEqual([5 * DAY, 5 * DAY]);
  });
});

describe("fileIdsIn", () => {
  it("finds image ids and UUIDs, also a video's with its format", () => {
    const text = `![](/api/files/abcdefghijklmnopqrstuv/display) ![](/api/videos/0b6f1b8e-1c5e-4b0e-9a64-2f2c4b1d6e7f) {"fileId":"ABCDEFGHIJKLMNOPQRSTUV"} 0b6f1b8e-1c5e-4b0e-9a64-2f2c4b1d6e70.webm toolongtobeanidatalltoolong`;
    expect([...fileIdsIn(text)].sort()).toEqual(["0b6f1b8e-1c5e-4b0e-9a64-2f2c4b1d6e70", "0b6f1b8e-1c5e-4b0e-9a64-2f2c4b1d6e7f", "ABCDEFGHIJKLMNOPQRSTUV", "abcdefghijklmnopqrstuv"]);
  });
});
