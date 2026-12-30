import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { TRIAL_FEEDS } from "../src/feeds";
import { MIGRATIONS, migrate } from "../../server/src/db/schema";
import { createTrialDb, StaleGeneration, TRIAL_LIMIT_BYTES, type Saved, type TrialStore } from "../src/trial-db";
import type { Sqlite } from "../src/sqlite";
import { wasmSqlite, ORIGIN, json } from "./helpers";

let sqlite: Sqlite;
beforeAll(async () => { sqlite = await wasmSqlite(); });

/** IndexedDB, as the tests have it: what was saved, in memory, with ways to fail and to hold a save */
function memoryStore(start?: Saved) {
  let saved = start;
  let previous: Saved | undefined;
  const store = {
    saves: 0,
    fail: false as false | "error" | "stale",
    hold: undefined as Promise<void> | undefined,
    get saved() { return saved; },
    get previous() { return previous; },
    async load() { return saved && { bytes: saved.bytes.slice(), generation: saved.generation }; },
    async save(bytes: Uint8Array, generation: number) {
      if (store.hold) await store.hold;
      if (store.fail === "error") throw new Error("QuotaExceededError");
      if (store.fail === "stale" || generation !== (saved?.generation ?? 0)) throw new StaleGeneration();
      store.saves++;
      saved = { bytes: bytes.slice(), generation: generation + 1 };
      return generation + 1;
    },
    async keepPrevious() { if (store.fail === "error") throw new Error("QuotaExceededError"); previous = saved && { bytes: saved.bytes.slice(), generation: saved.generation }; },
    /** a tombstone: the generation goes on, so a worker that read before 清空重來 cannot save over what follows */
    async clear() {
      if (store.fail === "error") throw new Error("QuotaExceededError");
      const generation = (saved?.generation ?? 0) + 1;
      saved = { bytes: new Uint8Array(0), generation };
      return generation;
    },
  } satisfies TrialStore & Record<string, unknown>;
  return store;
}

const trial = (store: TrialStore, limitBytes?: number) => createTrialDb({ sqlite, store, ...(limitBytes ? { limitBytes } : {}) });
/**
 * A read that writes by the way: a look at the inbox subscribes to the fixed feeds the site's trial-feeds.json has
 * (here one of them, fetched from a stub).
 */
function withFeedsFile() {
  const file = { version: "v", feeds: [{ url: TRIAL_FEEDS[0]!.url, title: TRIAL_FEEDS[0]!.title, fetchedAt: Date.now(), items: [] }] };
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(file), { headers: { "content-type": "application/json" } }));
}
afterEach(() => { vi.unstubAllGlobals(); });
const req = (path: string, init?: RequestInit) => new Request(`${ORIGIN}${path}`, init);
const names = async (t: ReturnType<typeof trial>) => (await (await t.handle(req("/api/spaces"))).json()).map((s: { name: string }) => s.name);

describe("the trial's database in the visitor's browser", () => {
  it("starts empty, and keeps a write once it is saved", async () => {
    const store = memoryStore();
    const t = trial(store);
    expect(await names(t)).toEqual([]);
    expect(store.saves).toBe(0);
    expect((await t.handle(req("/api/spaces", json("POST", { name: "白板" })))).status).toBe(201);
    expect(store.saves).toBe(1);
    // a new Service Worker (the browser stopped the old one) reads it back
    expect(await names(trial(store))).toEqual(["白板"]);
  });

  it("answers a write only once it is saved", async () => {
    const store = memoryStore();
    const t = trial(store);
    let release!: () => void;
    store.hold = new Promise((r) => { release = r; });
    let answered = false;
    const pending = t.handle(req("/api/spaces", json("POST", { name: "白板" }))).then((res) => { answered = true; return res; });
    await new Promise((r) => setTimeout(r, 50));
    expect(answered).toBe(false);
    release();
    expect((await pending).status).toBe(201);
  });

  it("does not hold a read for what it wrote by the way (the inbox bringing its feeds in): that save goes on in the background", async () => {
    withFeedsFile();
    const store = memoryStore();
    const t = trial(store);
    await t.handle(req("/api/spaces", json("POST", { name: "白板" })));
    let release!: () => void;
    store.hold = new Promise((r) => { release = r; });
    const later: Promise<unknown>[] = [];
    const res = await t.handle(req("/api/inbox"), { waitUntil: (p) => later.push(p) });
    expect(res.status).toBe(200);
    expect(later).toHaveLength(1);
    release();
    await Promise.all(later);
    expect(store.saves).toBe(2);
  });

  it("saves nothing for a read", async () => {
    const store = memoryStore();
    const t = trial(store);
    await t.handle(req("/api/spaces"));
    await t.handle(req("/api/search?q=x"));
    expect(store.saves).toBe(0);
  });

  it("drops a write it could not save, and says so", async () => {
    const store = memoryStore();
    const t = trial(store);
    await t.handle(req("/api/spaces", json("POST", { name: "存好的" })));
    store.fail = "error";
    const res = await t.handle(req("/api/spaces", json("POST", { name: "沒存到的" })));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "trial_save_failed" });
    expect(await names(t)).toEqual(["存好的"]);
    store.fail = false;
    await t.handle(req("/api/spaces", json("POST", { name: "之後的" })));
    expect((await names(trial(store))).sort()).toEqual(["之後的", "存好的"]);
  });

  it("reads again what another worker saved, rather than write over it", async () => {
    const store = memoryStore();
    const t = trial(store);
    await t.handle(req("/api/spaces", json("POST", { name: "這個的" })));
    const other = trial(store);
    await other.handle(req("/api/spaces", json("POST", { name: "另一個的" })));
    const res = await t.handle(req("/api/spaces", json("POST", { name: "舊的這個又寫" })));
    expect(res.status).toBe(503);
    expect((await names(t)).sort()).toEqual(["另一個的", "這個的"].sort());
  });

  it("keeps the database under its limit: a write that goes over is dropped, deleting still works", async () => {
    const empty = sqlite.open();
    migrate(empty as never);
    const store = memoryStore();
    const t = trial(store, empty.usedBytes() + 1_000_000);
    const body = "字".repeat(20_000);
    let status = 201;
    let n = 0;
    while (status === 201 && n < 20) status = (await t.handle(req("/api/articles", json("POST", { title: `筆記 ${n++}`, body })))).status;
    expect(status).toBe(413);
    const all = await (await t.handle(req("/api/articles"))).json();
    expect(all).toHaveLength(n - 1);
    expect(n).toBeGreaterThan(2);
    expect((await t.handle(req(`/api/articles/${all[0].id}`, { method: "DELETE" }))).status).toBe(204);
    expect(await (await trial(store, empty.usedBytes() + 1_000_000).handle(req("/api/articles"))).json()).toHaveLength(n - 2);
    expect(TRIAL_LIMIT_BYTES).toBe(16 * 1024 * 1024);
  });

  it("keeps a delete when the database is full, though it takes a little room, so the trash can be emptied", async () => {
    const store = memoryStore();
    const roomy = trial(store);
    const made = await (await roomy.handle(req("/api/articles", json("POST", { title: "要刪的", body: "字".repeat(5_000) })))).json();
    const full = trial(store, 1);
    expect((await full.handle(req("/api/articles", json("POST", { title: "放不下", body: "字".repeat(20_000) })))).status).toBe(413);
    expect((await full.handle(req(`/api/articles/${made.id}`, { method: "DELETE" }))).status).toBe(204);
    expect((await (await full.handle(req("/api/trash"))).json()).items.map((i: { id: string }) => i.id)).toEqual([made.id]);
    expect((await full.handle(req("/api/trash", { method: "DELETE" }))).status).toBe(200);
    expect((await (await trial(store).handle(req("/api/trash"))).json()).items).toEqual([]);
  });

  it("refuses a write a page elsewhere navigates here with (a form), and lets such a GET through", async () => {
    const store = memoryStore();
    const t = trial(store);
    const res = await t.handle(req("/api/spaces", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "name=x" }), { mode: "navigate" });
    expect(res.status).toBe(403);
    expect((await t.handle(req("/api/spaces"), { mode: "navigate" })).status).toBe(200);
    expect(store.saves).toBe(0);
  });

  it("starts over on 清空重來, from this site only", async () => {
    const store = memoryStore();
    const t = trial(store);
    await t.handle(req("/api/spaces", json("POST", { name: "白板" })));
    expect((await t.handle(req("/api/trial/reset", json("POST", undefined, { origin: "https://evil.example" })))).status).toBe(403);
    expect(await names(t)).toEqual(["白板"]);
    expect((await t.handle(req("/api/trial/reset", json("POST", undefined, { origin: ORIGIN })))).status).toBe(204);
    expect(await names(t)).toEqual([]);
    expect(await names(trial(store))).toEqual([]);
  });

  it("makes the template on a new database, once, and again after 清空重來", async () => {
    const store = memoryStore();
    let made = 0;
    const t = createTrialDb({ sqlite, store, fresh: async (app) => { made++; await app.request(`${ORIGIN}/api/spaces`, json("POST", { name: "範本" })); } });
    expect(await names(t)).toEqual(["範本"]);
    expect(await names(createTrialDb({ sqlite, store, fresh: async () => { made++; } }))).toEqual(["範本"]);
    expect(made).toBe(1);
    // 清空重來 leaves the template again
    await t.handle(req("/api/spaces", json("POST", { name: "自己的" })));
    await t.handle(req("/api/trial/reset", json("POST")));
    expect(await names(t)).toEqual(["範本"]);
    expect(made).toBe(2);
  });

  describe("when things go wrong", () => {
    const LIMIT_ROOM = 1_000_000;
    const limited = async (store: TrialStore) => {
      const empty = sqlite.open();
      migrate(empty as never);
      return trial(store, empty.usedBytes() + LIMIT_ROOM);
    };
    const tooBig = () => json("POST", { title: "太大", body: "字".repeat(LIMIT_ROOM) });

    it("still opens every board when the database is full, and edits that take no more room go through", async () => {
      const store = memoryStore();
      const t = await limited(store);
      const ids: string[] = [];
      for (let i = 0; i < 30; i++) ids.push((await (await t.handle(req("/api/spaces", json("POST", { name: `白板 ${i}` })))).json()).id);
      let status = 201;
      for (let n = 0; status === 201 && n < 40; n++) status = (await t.handle(req("/api/articles", json("POST", { title: `筆記 ${n}`, body: "字".repeat(20_000) })))).status;
      expect(status).toBe(413);
      for (const id of ids) expect((await t.handle(req(`/api/spaces/${id}/elements`))).status).toBe(200);
      expect((await t.handle(req(`/api/spaces/${ids[0]}`, json("PATCH", { name: "改名" })))).status).toBe(200);
      expect(await names(await limited(store))).toContain("改名");
    });

    it("lets a save behind a read finish before reading the saved database again", async () => {
      withFeedsFile();
      const store = memoryStore();
      const t = await limited(store);
      await t.handle(req("/api/spaces", json("POST", { name: "白板" })));
      let release!: () => void;
      store.hold = new Promise((r) => { release = r; });
      const later: Promise<unknown>[] = [];
      await t.handle(req("/api/inbox"), { waitUntil: (p) => later.push(p) });
      expect(later).toHaveLength(1);
      const over = t.handle(req("/api/articles", tooBig()));
      release();
      store.hold = undefined;
      expect((await over).status).toBe(413);
      await Promise.all(later);
      expect((await t.handle(req("/api/spaces", json("POST", { name: "之後的" })))).status).toBe(201);
    });

    it("reads again what another worker saved when a save behind a read finds it", async () => {
      withFeedsFile();
      const store = memoryStore();
      const t = trial(store);
      await t.handle(req("/api/spaces", json("POST", { name: "這個的" })));
      await trial(store).handle(req("/api/spaces", json("POST", { name: "另一個的" })));
      const later: Promise<unknown>[] = [];
      await t.handle(req("/api/inbox"), { waitUntil: (p) => later.push(p) });
      expect(later).toHaveLength(1);
      await Promise.all(later);
      expect((await names(t)).sort()).toEqual(["另一個的", "這個的"].sort());
    });

    it("never lets a worker that read before 清空重來 save over what came after it", async () => {
      const store = memoryStore();
      const before = trial(store);
      await before.handle(req("/api/spaces", json("POST", { name: "清空前" })));
      const after = trial(store);
      await after.handle(req("/api/trial/reset", json("POST")));
      await after.handle(req("/api/spaces", json("POST", { name: "清空後" })));
      expect((await before.handle(req("/api/spaces", json("POST", { name: "舊的又寫" })))).status).toBe(503);
      expect(await names(trial(store))).toEqual(["清空後"]);
    });

    it("keeps working when 清空重來 could not be saved", async () => {
      const store = memoryStore();
      const t = trial(store);
      await t.handle(req("/api/spaces", json("POST", { name: "白板" })));
      store.fail = "error";
      expect((await t.handle(req("/api/trial/reset", json("POST")))).status).toBe(503);
      store.fail = false;
      expect(await names(t)).toEqual(["白板"]);
      expect((await t.handle(req("/api/spaces", json("POST", { name: "再一個" })))).status).toBe(201);
    });

    it("does not take a save that failed while bringing the database up to date for old data", async () => {
      const db = sqlite.open();
      migrate(db as never);
      db.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(String(MIGRATIONS.length - 27));
      // the twenty-seven migrations after it are run again: make them safe to (a version 27 behind with v45–71 undone;
      // v64's and v67's columns go with agent_jobs, v66's with day_views, v70's and v71's with todos and review_chats)
      db.exec(`DROP TABLE todos; DROP TABLE connector_calls; DROP TABLE review_chats; DROP INDEX articles_inbox_kept; DROP TABLE file_unused; ALTER TABLE articles DROP COLUMN inbox_kept_source; ALTER TABLE articles DROP COLUMN inbox_kept_at;
        DROP TRIGGER day_views_inbox_gone; DROP TRIGGER articles_kept; ALTER TABLE articles DROP COLUMN kept_version; DROP TABLE daily_reviews; DROP TABLE day_views; DROP TABLE article_pdf_places; DROP INDEX articles_by_pdf; ALTER TABLE articles DROP COLUMN pdf_id; DROP TABLE pdf_files; ALTER TABLE articles DROP COLUMN brief_sections; ALTER TABLE articles DROP COLUMN clip_note; DROP TABLE article_version_parts; DROP TABLE article_versions; ALTER TABLE articles DROP COLUMN brief; ALTER TABLE articles DROP COLUMN deleted_at; ALTER TABLE spaces DROP COLUMN deleted_at; ALTER TABLE elements DROP COLUMN with_space;
        DROP TRIGGER agent_files_of_job; DROP TABLE agent_files; DROP TABLE file_drops;
        DROP INDEX articles_in_inbox; DROP INDEX articles_inbox_key; DROP INDEX feed_items_by_article; ALTER TABLE articles DROP COLUMN inbox_since;
        ALTER TABLE articles DROP COLUMN inbox_source; ALTER TABLE articles DROP COLUMN inbox_key; ALTER TABLE articles DROP COLUMN translated_at;
        ALTER TABLE articles DROP COLUMN inbox_skipped_at; DROP TABLE agent_threads; DROP TABLE agent_jobs; DROP TABLE agent_changes; DROP TABLE agent_proposals;
        DROP TABLE book_categories; ALTER TABLE spaces DROP COLUMN kind; ALTER TABLE api_tokens DROP COLUMN read_only`);
      const store = memoryStore({ bytes: db.export(), generation: 5 });
      store.fail = "error";
      const t = trial(store);
      const first = await t.handle(req("/api/spaces"));
      expect(first.status).toBe(503);
      expect(await first.json()).toEqual({ error: "trial_unavailable" });
      store.fail = false;
      expect((await t.handle(req("/api/spaces"))).status).toBe(200);
      expect(store.saved?.generation).toBe(6);
    });

    it("lets two workers that both start on an empty database end with one template", async () => {
      const store = memoryStore();
      const fresh = async (app: { request: (url: string, init?: RequestInit) => Response | Promise<Response> }) => { await app.request(`${ORIGIN}/api/spaces`, json("POST", { name: "範本" })); };
      const a = createTrialDb({ sqlite, store, fresh });
      const b = createTrialDb({ sqlite, store, fresh });
      const [ra, rb] = await Promise.all([a.handle(req("/api/spaces")), b.handle(req("/api/spaces"))]);
      expect([ra.status, rb.status]).toEqual([200, 200]);
      expect(await names(a)).toEqual(["範本"]);
      expect(await names(b)).toEqual(["範本"]);
    });
  });

  describe("a database it cannot bring up to date", () => {
    const behind = () => {
      // one migration short, as if saved by the trial before the last one; that migration then fails (its table is there)
      const db = sqlite.open();
      migrate(db as never);
      db.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(String(MIGRATIONS.length - 1));
      return { bytes: db.export(), generation: 3 };
    };

    it("keeps what it had, answers trial_data_old, and starts over when asked", async () => {
      const store = memoryStore(behind());
      const t = trial(store);
      const res = await t.handle(req("/api/spaces"));
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "trial_data_old" });
      expect(await (await t.handle(req("/api/auth/me"))).json()).toEqual({ owner: true, admin: false, trial: true, dataOld: true });
      expect(store.previous?.generation).toBe(3);
      expect(store.saved?.generation).toBe(3);
      expect((await t.handle(req("/api/trial/reset", json("POST")))).status).toBe(204);
      expect(await names(t)).toEqual([]);
      expect(await (await t.handle(req("/api/auth/me"))).json()).toEqual({ owner: true, admin: false, trial: true });
    });

    it("the same for one from a newer trial, or no database at all", async () => {
      const newer = sqlite.open();
      migrate(newer as never);
      newer.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(String(MIGRATIONS.length + 1));
      for (const saved of [{ bytes: newer.export(), generation: 1 }, { bytes: new TextEncoder().encode("not a database"), generation: 1 }]) {
        const res = await trial(memoryStore(saved)).handle(req("/api/spaces"));
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ error: "trial_data_old" });
      }
    });
  });
});
