import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { makeApp, login, json } from "./helpers";
import { MIGRATIONS } from "../src/db/schema";
import { openDb } from "../src/db/open";
import { FILE_NAMING_COLUMNS, NEVER_NAMES_FILES } from "../src/infrastructure/sqlite/unused-file-repository";

const DAY = 24 * 3600_000;
const png = (color: string) => sharp({ create: { width: 40, height: 30, channels: 3, background: color } }).png().toBuffer();
const send = (app: ReturnType<typeof makeApp>["app"], method: string, path: string, cookie?: string, body?: unknown) =>
  app.request(path, body === undefined ? { method, headers: cookie ? { cookie } : {} } : { method, ...json(body, cookie) });
const pic = (id: string) => `![](/api/files/${id}/display)`;

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  const upload = async (color: string) => {
    const res = await ctx.app.request("/api/files", { method: "POST", headers: { "content-type": "image/png", cookie }, body: await png(color) });
    return (await res.json()).id as string;
  };
  const unused = () => ctx.services.unusedFiles.list().map((f) => f.id);
  return { ...ctx, cookie, upload, unused };
}

describe("unused images and videos (docs/superpowers/specs/2026-12-19-unused-images-design.md)", () => {
  it("marks an image nothing uses, once it was uploaded a day ago, and removes it 30 days on, from disk too", async () => {
    const { app, services, upload, unused, clock, filesDir } = await setup();
    const gone = await upload("#c84");
    const kept = await upload("#48c");
    services.reading.createArticle({ title: "a", body: pic(kept) });
    // uploaded just now: it may be in a draft not saved yet
    services.unusedFiles.check();
    expect(unused()).toEqual([]);

    clock.t += DAY + 1;
    services.unusedFiles.check();
    expect(services.unusedFiles.list()).toEqual([expect.objectContaining({ kind: "image", id: gone, since: clock.t, width: 40, height: 30 })]);

    clock.t += 30 * DAY - 1;
    services.unusedFiles.check();
    expect(unused()).toEqual([gone]);
    clock.t += 2;
    services.unusedFiles.check();
    expect(unused()).toEqual([]);
    const cookie = await login(app);
    expect((await send(app, "GET", `/api/files/${gone}/display`, cookie)).status).toBe(404);
    expect((await send(app, "GET", `/api/files/${kept}/display`, cookie)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(existsSync(join(filesDir, `${gone}.display.webp`))).toBe(false);
    expect(existsSync(join(filesDir, `${kept}.display.webp`))).toBe(true);
  });

  it("checks once a day, however often it is asked", async () => {
    const { app, services, cookie, upload, unused, clock } = await setup();
    const img = await upload("#c84");
    const s = services.spaces.create("白板");
    await send(app, "PUT", `/api/spaces/${s.id}/elements`, cookie,
      { upserts: [{ id: "i1", kind: "image", text: "", data: { type: "image", fileId: img, x: 0 } }], deletes: [] });
    clock.t += DAY + 1;
    services.unusedFiles.check();
    await send(app, "PUT", `/api/spaces/${s.id}/elements`, cookie, { upserts: [], deletes: ["i1"] });
    clock.t += DAY - 1;
    services.unusedFiles.check();
    expect(unused()).toEqual([]);
    clock.t += 2;
    services.unusedFiles.check();
    expect(unused()).toEqual([img]);
  });

  it("keeps an image an old version of an article still shows (Paul, 2026-12-19)", async () => {
    const { services, upload, unused, clock } = await setup();
    const before = await upload("#c84");
    const after = await upload("#48c");
    const a = services.reading.createArticle({ title: "開發紀錄", body: pic(before) });
    clock.t += 2 * 3600_000;
    services.reading.updateArticle(a.id, { body: pic(after), base: services.reading.getArticle(a.id)!.version });
    clock.t += DAY;
    services.unusedFiles.check();
    expect(unused()).toEqual([]);
  });

  it("keeps what anything else names: a board, a cover, a translation, an AI proposal, the trash", async () => {
    const { app, services, cookie, upload, unused, clock, db } = await setup();
    const ids: string[] = [];
    for (const c of ["#100", "#200", "#300", "#400", "#500", "#600", "#700"]) ids.push(await upload(c));
    const [onBoard, cover, translated, proposed, inTrash, onTrashedBoard, deletedOff] = ids as [string, string, string, string, string, string, string];
    const s = services.spaces.create("白板");
    const image = (id: string, fileId: string) => ({ id, kind: "image", text: "", data: { type: "image", fileId, x: 0 } });
    await send(app, "PUT", `/api/spaces/${s.id}/elements`, cookie, { upserts: [image("i1", onBoard), image("i2", deletedOff)], deletes: [] });
    await send(app, "PUT", `/api/spaces/${s.id}/elements`, cookie, { upserts: [], deletes: ["i2"] });
    db.prepare("UPDATE spaces SET cover_file_id = ? WHERE id = ?").run(cover, s.id);
    const a = services.reading.createArticle({ title: "a", body: "x" });
    db.prepare("INSERT INTO article_translations (article_id, title, body, source_version, model, created_at) VALUES (?, 't', ?, 1, 'm', 0)")
      .run(a.id, pic(translated));
    db.prepare("INSERT INTO agent_proposals (id, scope, scope_id, job_id, status, base, content, places, created_at, updated_at) VALUES ('p1', 'article', ?, 'j1', 'open', 1, ?, 0, 0, 0)")
      .run(a.id, pic(proposed));
    const b = services.reading.createArticle({ title: "b", body: pic(inTrash) });
    services.reading.deleteArticle(b.id);
    const t = services.spaces.create("要刪的");
    await send(app, "PUT", `/api/spaces/${t.id}/elements`, cookie, { upserts: [image("i3", onTrashedBoard)], deletes: [] });
    services.spaces.delete(t.id);

    clock.t += DAY + 1;
    services.unusedFiles.check();
    // an element deleted from a board that is not in the trash does not come back with it
    expect(unused()).toEqual([deletedOff]);
  });

  it("lets go of a mark once the image is used again, and never removes one in use", async () => {
    const { services, upload, unused, clock, files } = await setup();
    const img = await upload("#c84");
    clock.t += DAY + 1;
    services.unusedFiles.check();
    expect(unused()).toEqual([img]);
    services.reading.createArticle({ title: "放回來", body: pic(img) });
    clock.t += DAY;
    services.unusedFiles.check();
    expect(unused()).toEqual([]);
    clock.t += 40 * DAY;
    services.unusedFiles.check();
    expect(files.meta(img)).toBeDefined();
  });

  it("checks again before removing: an image used since the last check stays", async () => {
    const { services, upload, clock, files } = await setup();
    const img = await upload("#c84");
    clock.t += DAY + 1;
    services.unusedFiles.check();
    clock.t += 30 * DAY - 1000;
    services.unusedFiles.check();
    services.reading.createArticle({ title: "剛放回來", body: pic(img) });
    clock.t += 2000;
    // due, but the daily check has not come: what is due goes by the hour, and is checked again first
    services.unusedFiles.expire();
    expect(files.meta(img)).toBeDefined();
  });

  it("treats a video like an image", async () => {
    const { app, services, cookie, unused, clock } = await setup();
    const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d, 0, 0, 0, 0, 0, 0, 0, 0]);
    const res = await app.request("/api/videos", { method: "POST", headers: { "content-type": "video/webm", cookie }, body: webm });
    expect(res.ok).toBe(true);
    const { id } = await res.json();
    clock.t += DAY + 1;
    services.unusedFiles.check();
    expect(services.unusedFiles.list()).toEqual([expect.objectContaining({ kind: "video", id, format: "webm" })]);
    expect(unused()).toEqual([id]);
  });

  it("the trash removes an image only an article's old versions showed, with the article", async () => {
    const { services, upload, clock, files } = await setup();
    const before = await upload("#c84");
    const after = await upload("#48c");
    const a = services.reading.createArticle({ title: "a", body: pic(before) });
    clock.t += 2 * 3600_000;
    services.reading.updateArticle(a.id, { body: pic(after), base: services.reading.getArticle(a.id)!.version });
    services.reading.deleteArticle(a.id);
    services.trash.empty();
    expect(files.meta(before)).toBeUndefined();
    expect(files.meta(after)).toBeUndefined();
  });

  it("the trash keeps an image another article's old version still shows", async () => {
    const { services, upload, clock, files } = await setup();
    const img = await upload("#c84");
    const other = services.reading.createArticle({ title: "other", body: pic(img) });
    clock.t += 2 * 3600_000;
    services.reading.updateArticle(other.id, { body: "換掉了", base: services.reading.getArticle(other.id)!.version });
    const a = services.reading.createArticle({ title: "a", body: pic(img) });
    services.reading.deleteArticle(a.id);
    services.trash.empty();
    expect(files.meta(img)).toBeDefined();
  });
});

describe("unused images in the trash", () => {
  it("lists them with the articles and boards, counts their bytes, and never restores them", async () => {
    const { app, services, cookie, upload, clock, files } = await setup();
    const img = await upload("#c84");
    const a = services.reading.createArticle({ title: "刪掉的", body: "x" });
    clock.t += DAY + 1;
    services.unusedFiles.check();
    clock.t += 1000;
    services.reading.deleteArticle(a.id);
    const view = await (await send(app, "GET", "/api/trash", cookie)).json();
    const bytes = files.meta(img)!.bytes;
    expect(view.items).toEqual([
      { kind: "article", id: a.id, title: "刪掉的", deletedAt: clock.t, expiresAt: clock.t + 30 * DAY },
      { kind: "image", id: img, title: "", deletedAt: clock.t - 1000, expiresAt: clock.t - 1000 + 30 * DAY, bytes, width: 40, height: 30 },
    ]);
    expect(view.bytes).toBeGreaterThan(bytes);
    expect((await (await send(app, "GET", "/api/trash/size", cookie)).json()).count).toBe(2);
    expect((await send(app, "POST", `/api/trash/${img}/restore`, cookie)).status).toBe(404);
  });

  it("removes one for good when asked, and all with the trash emptied", async () => {
    const { app, services, cookie, upload, clock, files } = await setup();
    const one = await upload("#c84");
    const two = await upload("#48c");
    const a = services.reading.createArticle({ title: "a", body: "x" });
    clock.t += DAY + 1;
    services.unusedFiles.check();
    expect(await (await send(app, "DELETE", `/api/trash/${one}`, cookie)).json()).toEqual({ purged: 1 });
    expect(files.meta(one)).toBeUndefined();
    expect(files.meta(two)).toBeDefined();
    services.reading.deleteArticle(a.id);
    expect(await (await send(app, "DELETE", "/api/trash", cookie)).json()).toEqual({ purged: 2 });
    expect(files.meta(two)).toBeUndefined();
    expect(services.trash.list().items).toEqual([]);
  });

  it("does not remove one used again since it was marked", async () => {
    const { app, services, cookie, upload, clock, files } = await setup();
    const img = await upload("#c84");
    clock.t += DAY + 1;
    services.unusedFiles.check();
    services.reading.createArticle({ title: "放回去", body: pic(img) });
    expect((await send(app, "DELETE", `/api/trash/${img}`, cookie)).status).toBe(404);
    expect(files.meta(img)).toBeDefined();
  });

  it("answers a visitor with the same 401, and a read-only token with 403", async () => {
    const { app, services, upload, clock } = await setup();
    const img = await upload("#c84");
    clock.t += DAY + 1;
    services.unusedFiles.check();
    for (const path of [`/api/trash/${img}`, "/api/trash/nope"]) {
      const res = await send(app, "DELETE", path);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    const cookie = await login(app);
    const { token } = await (await app.request("/api/tokens", { method: "POST", ...json({ name: "只讀", readOnly: true }, cookie) })).json();
    const res = await app.request(`/api/trash/${img}`, { method: "DELETE", headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "read_only_token" });
    expect(services.unusedFiles.list()).toHaveLength(1);
  });
});

describe("removing an image from 版本歷史", () => {
  it("removes one only old versions show, and keeps one anything else uses", async () => {
    const { app, services, cookie, upload, clock, files } = await setup();
    const before = await upload("#c84");
    const after = await upload("#48c");
    const a = services.reading.createArticle({ title: "開發紀錄", body: pic(before) });
    clock.t += 2 * 3600_000;
    services.reading.updateArticle(a.id, { body: pic(after), base: services.reading.getArticle(a.id)!.version });
    expect(await (await send(app, "GET", `/api/media/${before}`, cookie)).json()).toEqual({ kind: "image", inUse: false });
    expect(await (await send(app, "GET", `/api/media/${after}`, cookie)).json()).toEqual({ kind: "image", inUse: true });

    const refused = await send(app, "DELETE", `/api/media/${after}`, cookie);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "file_in_use" });
    expect(files.meta(after)).toBeDefined();

    expect(await (await send(app, "DELETE", `/api/media/${before}`, cookie)).json()).toEqual({ removed: true });
    expect(files.meta(before)).toBeUndefined();
    expect((await send(app, "GET", `/api/files/${before}/display`, cookie)).status).toBe(404);
    // the old version keeps its words
    const [version] = services.articleHistory.list(a.id)!;
    expect(services.articleHistory.get(a.id, version!.id)!.body).toBe(pic(before));
    expect((await send(app, "DELETE", `/api/media/${before}`, cookie)).status).toBe(404);
    expect((await send(app, "GET", `/api/media/${before}`, cookie)).status).toBe(404);
  });

  it("answers a visitor with the same 401, and a read-only token can only look", async () => {
    const { app, upload } = await setup();
    const img = await upload("#c84");
    const bodies = new Set<string>();
    for (const [method, path] of [["GET", `/api/media/${img}`], ["DELETE", `/api/media/${img}`], ["GET", "/api/media/nope"], ["DELETE", "/api/media/nope"]] as const) {
      const res = await send(app, method, path);
      expect(res.status, `${method} ${path}`).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    const cookie = await login(app);
    const { token } = await (await app.request("/api/tokens", { method: "POST", ...json({ name: "只讀", readOnly: true }, cookie) })).json();
    const bearer = { authorization: `Bearer ${token}` };
    expect((await app.request(`/api/media/${img}`, { headers: bearer })).status).toBe(200);
    const res = await app.request(`/api/media/${img}`, { method: "DELETE", headers: bearer });
    expect(res.status).toBe(403);
    expect(await (await send(app, "GET", `/api/media/${img}`, cookie)).json()).toEqual({ kind: "image", inUse: false });
  });
});

describe("which tables may name a stored file", () => {
  it("has every table sorted: scanned for file ids, or never naming one", () => {
    const db = openDb(":memory:");
    expect(MIGRATIONS.length).toBeGreaterThan(0);
    const tables = db.prepare<[], string>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
      AND name NOT LIKE 'search_fts%'`).pluck().all();
    const sorted = new Set([...Object.keys(FILE_NAMING_COLUMNS), ...NEVER_NAMES_FILES]);
    const missing = tables.filter((t) => !sorted.has(t));
    expect(missing, "a new table: add it to FILE_NAMING_COLUMNS (it may hold an image or video id) or NEVER_NAMES_FILES in "
      + "server/src/infrastructure/sqlite/unused-file-repository.ts").toEqual([]);
    for (const [table, columns] of Object.entries(FILE_NAMING_COLUMNS)) {
      const have = db.prepare<[], string>(`SELECT name FROM pragma_table_info('${table}')`).pluck().all();
      for (const c of columns) expect(have, `${table}.${c}`).toContain(c);
    }
  });
});
