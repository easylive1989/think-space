import { describe, it, expect } from "vitest";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db/open";
import Database from "better-sqlite3";
import { migrate, MIGRATIONS } from "../src/db/schema";
import { storedKeysRemovedAt } from "../src/db/stored-keys";
import { dropStoredAiKeysAt } from "../src/db/stored-keys-file";
import { indexText } from "../src/search/normalize";

describe("AI keys kept on the server before 2026-11-18", () => {
  const KEYS = { "ai.apiKey": "sk-ant-stored-0001", "openai.apiKey": "sk-proj-stored-0002", "google.apiKey": "AIza-stored-0003", "groq.apiKey": "gsk_stored_0004" };
  const put = (db: Database.Database) => {
    const set = db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)");
    for (const [k, v] of Object.entries(KEYS)) set.run(k, v);
  };
  const stored = (db: Database.Database) => db.prepare("SELECT key FROM meta WHERE key LIKE '%apiKey'").pluck().all();

  it("are deleted every time the database opens: after the upgrade, and again after a rollback wrote one back", () => {
    const path = join(mkdtempSync(join(tmpdir(), "think-keys-")), "think.db");
    let db = openDb(path);
    put(db);
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('ai.model', 'claude-opus-5-5'), ('groq.model', 'whisper-1')").run();
    db.close();
    db = openDb(path);
    expect(stored(db)).toEqual([]);
    // that there were keys is remembered (the settings page says so once), never what they were
    expect(Number(db.prepare("SELECT value FROM meta WHERE key = 'ai.keysRemovedAt'").pluck().get())).toBeGreaterThan(0);
    expect(storedKeysRemovedAt(openDb(":memory:"))).toBeNull();
    // what is not a key stays
    expect(db.prepare("SELECT value FROM meta WHERE key IN ('ai.model', 'groq.model') ORDER BY key").pluck().all()).toEqual(["claude-opus-5-5", "whisper-1"]);
    // the release before, put back by a rollback, keeps a key again; the next upgrade drops it again
    put(db);
    db.close();
    db = openDb(path);
    expect(stored(db)).toEqual([]);
    db.close();
  });

  it("leave no copy in the database's pages (secure_delete), and the setting is put back after", () => {
    const path = join(mkdtempSync(join(tmpdir(), "think-keys-")), "think.db");
    let db = openDb(path);
    put(db);
    db.pragma("wal_checkpoint(TRUNCATE)");
    db.close();
    expect(readFileSync(path).includes("sk-ant-stored-0001")).toBe(true);
    db = openDb(path);
    expect(db.pragma("secure_delete", { simple: true })).toBe(0);
    db.pragma("wal_checkpoint(TRUNCATE)");
    db.close();
    const bytes = readFileSync(path);
    for (const key of Object.values(KEYS)) expect(bytes.includes(key), key).toBe(false);
  });

  it("are deleted from a database file that is not opened as a workspace (a disabled account's), leaving the rest be", () => {
    const dir = mkdtempSync(join(tmpdir(), "think-keys-"));
    const path = join(dir, "think.db");
    const db = openDb(path);
    put(db);
    db.close();
    expect(dropStoredAiKeysAt(path)).toBe(true);
    const after = new Database(path);
    expect(stored(after)).toEqual([]);
    expect(after.prepare("SELECT value FROM meta WHERE key='schema_version'").pluck().get()).toBe(String(MIGRATIONS.length));
    after.close();
    // a file that is not there is not made, and one that is no database is left alone
    expect(dropStoredAiKeysAt(join(dir, "missing.db"))).toBe(false);
    expect(existsSync(join(dir, "missing.db"))).toBe(false);
    writeFileSync(join(dir, "junk.db"), "not a database");
    expect(dropStoredAiKeysAt(join(dir, "junk.db"))).toBe(false);
  });
});

describe("openDb", () => {
  it("creates all tables", () => {
    const db = openDb(":memory:");
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").pluck().all();
    expect(names).toEqual(expect.arrayContaining(["spaces", "elements", "outbox", "meta", "notion_pages"]));
  });

  it("migrate is idempotent and records the latest schema version", () => {
    const db = openDb(":memory:");
    expect(() => migrate(db)).not.toThrow();
    expect(db.prepare("SELECT value FROM meta WHERE key='schema_version'").pluck().get()).toBe(String(MIGRATIONS.length));
  });

  it("upgrades a v1 database in place", () => {
    const db = new Database(":memory:");
    db.exec(MIGRATIONS[0] as string);
    db.prepare("INSERT INTO outbox (entity_type, entity_id, changed_at) VALUES ('space', 's1', 5)").run();
    migrate(db);
    expect(db.prepare("SELECT value FROM meta WHERE key='schema_version'").pluck().get()).toBe(String(MIGRATIONS.length));
    expect(db.prepare("SELECT seq, next_attempt_at FROM outbox").get()).toEqual({ seq: 1, next_attempt_at: 0 });
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").pluck().all();
    expect(tables).toContain("notion_pages");
  });

  it("keeps every article from before public articles hidden (v26)", () => {
    const db = new Database(":memory:");
    for (const step of MIGRATIONS.slice(0, 25)) {
      if (typeof step === "string") db.exec(step);
      else step(db);
    }
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '25')").run();
    db.prepare(`INSERT INTO articles (id, title, body, version, created_at, updated_at) VALUES ('a1', 'T', 'x', 3, 1, 2)`).run();
    migrate(db);
    expect(db.prepare("SELECT is_public, version, updated_at FROM articles WHERE id = 'a1'").get())
      .toEqual({ is_public: 0, version: 3, updated_at: 2 });
  });

  it("keeps every whiteboard made before as a free board (v48)", () => {
    const db = new Database(":memory:");
    for (const step of MIGRATIONS.slice(0, 47)) {
      if (typeof step === "string") db.exec(step);
      else step(db);
    }
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '47')").run();
    db.prepare("INSERT INTO spaces (id, name, is_public, created_at, updated_at) VALUES ('s1', '白板', 0, 1, 2)").run();
    migrate(db);
    expect(db.prepare("SELECT id, kind, updated_at FROM spaces").all()).toEqual([{ id: "s1", kind: null, updated_at: 2 }]);
  });

  it("keeps an AI message made before its use was counted, as not known (v67)", () => {
    const db = new Database(":memory:");
    for (const step of MIGRATIONS.slice(0, 66)) {
      if (typeof step === "string") db.exec(step);
      else step(db);
    }
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '66')").run();
    db.prepare("INSERT INTO agent_jobs (id, thread_id, scope, scope_id, created_at, seq, text, status) VALUES ('j1', 't1', 'ask', '', 1, 1, 'hi', 'done')").run();
    migrate(db);
    expect(db.prepare("SELECT text, ended_at, asks, input_tokens, cached_tokens, output_tokens FROM agent_jobs").get())
      .toEqual({ text: "hi", ended_at: null, asks: null, input_tokens: null, cached_tokens: null, output_tokens: null });
  });

  it("numbers the top folders as the tree showed them, by name, keeping their updatedAt (v43)", () => {
    const db = new Database(":memory:");
    for (const step of MIGRATIONS.slice(0, 42)) {
      if (typeof step === "string") db.exec(step);
      else step(db);
    }
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '42')").run();
    const add = db.prepare("INSERT INTO folders (id, name, parent_id, created_at, updated_at, deleted) VALUES (?, ?, ?, 1, 2, ?)");
    add.run("f1", "部落格", null, 0); add.run("f2", "儲存文章", null, 0); add.run("f3", "心理學", "f1", 0); add.run("f4", "舊的", null, 1);
    migrate(db);
    expect(db.prepare("SELECT id, position, updated_at FROM folders ORDER BY id").all()).toEqual([
      { id: "f1", position: 0, updated_at: 2 }, { id: "f2", position: 1, updated_at: 2 },
      { id: "f3", position: null, updated_at: 2 }, { id: "f4", position: null, updated_at: 2 },
    ]);
  });

  it("drops the translations kept beside articles, keeping each original, its version and its search (v40)", () => {
    const db = new Database(":memory:");
    for (const step of MIGRATIONS.slice(0, 39)) {
      if (typeof step === "string") db.exec(step);
      else step(db);
    }
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '39')").run();
    const article = db.prepare(`INSERT INTO articles (id, title, body, version, created_at, updated_at, deleted) VALUES (?, ?, ?, 3, 1, 2, ?)`);
    article.run("a1", "Apple", "an apple a day", 0);
    article.run("a2", "Gone", "deleted one", 1);
    const translation = db.prepare(`INSERT INTO article_translations (article_id, title, body, source_version, model, created_at)
      VALUES (?, ?, ?, 3, 'm', 5)`);
    translation.run("a1", "蘋果", "一天一蘋果");
    translation.run("a2", "沒了", "刪掉的");
    db.prepare("INSERT INTO search_docs (element_id, norm) VALUES ('a1', ?)").run(indexText("Apple an apple a day 蘋果 一天一蘋果"));
    migrate(db);
    expect(db.prepare("SELECT COUNT(*) FROM article_translations").pluck().get()).toBe(0);
    expect(db.prepare("SELECT title, body, version, updated_at FROM articles WHERE id = 'a1'").get())
      .toEqual({ title: "Apple", body: "an apple a day", version: 3, updated_at: 2 });
    const norm = db.prepare("SELECT norm FROM search_docs WHERE element_id = 'a1'").pluck().get() as string;
    expect(norm).toContain(indexText("apple a day"));
    expect(norm).not.toContain(indexText("蘋果"));
    expect(db.prepare("SELECT COUNT(*) FROM search_docs WHERE element_id = 'a2'").pluck().get()).toBe(0);
  });

  it("makes every passage of a book a yellow highlight (v17), its search kept", () => {
    const db = new Database(":memory:");
    for (const step of MIGRATIONS.slice(0, 16)) {
      if (typeof step === "string") db.exec(step);
      else step(db);
    }
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '16')").run();
    db.prepare(`INSERT INTO books (id, title, author, format, bytes, sha256, version, created_at, updated_at)
      VALUES ('b1', '快思慢想', NULL, 'pdf', 10, 'x', 1, 1, 1)`).run();
    const add = db.prepare(`INSERT INTO passages (id, doc_id, doc_kind, locator, quote, location_label, created_at, deleted)
      VALUES (?, 'b1', 'book', ?, ?, ?, ?, ?)`);
    add.run("p1", JSON.stringify({ kind: "pdf", page: 4 }), "系統一快速直覺", "p.4", 7, 0);
    add.run("p2", JSON.stringify({ kind: "pdf", page: 5 }), "刪掉的", "", 8, 1);
    migrate(db);
    expect(db.prepare("SELECT * FROM highlights ORDER BY id").all()).toEqual([
      { id: "p1", quote: "系統一快速直覺", color: null, doc_kind: "book", doc_id: "b1", locator: JSON.stringify({ kind: "pdf", page: 4 }),
        location_label: "p.4", source: null, version: 1, created_at: 7, updated_at: 7, deleted: 0 },
      { id: "p2", quote: "刪掉的", color: null, doc_kind: "book", doc_id: "b1", locator: JSON.stringify({ kind: "pdf", page: 5 }),
        location_label: null, source: null, version: 1, created_at: 8, updated_at: 8, deleted: 1 },
    ]);
    // the live one is found by its words and its book's name
    expect(db.prepare("SELECT element_id FROM search_docs").pluck().all()).toEqual(["p1"]);
    const norm = db.prepare("SELECT norm FROM search_docs WHERE element_id = 'p1'").pluck().get() as string;
    expect(norm).toContain(indexText("系統一快速直覺"));
    expect(norm).toContain(indexText("快思慢想"));
  });

  it("brings over, each time it opens, what a release before v17 wrote to its passages after a rollback", () => {
    const db = openDb(":memory:");
    db.prepare(`INSERT INTO books (id, title, author, format, bytes, sha256, version, created_at, updated_at)
      VALUES ('b1', '快思慢想', NULL, 'pdf', 10, 'x', 1, 1, 1)`).run();
    // (that release: two passages)
    const add = db.prepare(`INSERT INTO passages (id, doc_id, doc_kind, locator, quote, location_label, created_at, deleted)
      VALUES (?, 'b1', 'book', ?, ?, ?, ?, 0)`);
    add.run("q1", JSON.stringify({ kind: "pdf", page: 2 }), "回滾時摘的", "p.2", 20);
    add.run("q2", JSON.stringify({ kind: "pdf", page: 3 }), "回滾後才摘的", "p.3", 21);
    migrate(db);
    migrate(db);
    expect(db.prepare("SELECT id, quote, color, doc_id, location_label, version, created_at, updated_at, deleted FROM highlights ORDER BY id").all())
      .toEqual([
        { id: "q1", quote: "回滾時摘的", color: null, doc_id: "b1", location_label: "p.2", version: 1, created_at: 20, updated_at: 20, deleted: 0 },
        { id: "q2", quote: "回滾後才摘的", color: null, doc_id: "b1", location_label: "p.3", version: 1, created_at: 21, updated_at: 21, deleted: 0 },
      ]);
    expect(db.prepare("SELECT element_id FROM search_docs ORDER BY element_id").pluck().all()).toEqual(["q1", "q2"]);
    expect(db.prepare("SELECT norm FROM search_docs WHERE element_id = 'q1'").pluck().get()).toContain(indexText("快思慢想"));
  });

  it("turns, each time it opens, every text card left into a sticky note, its text and look kept", () => {
    const db = openDb(":memory:");
    db.exec(`INSERT INTO spaces (id, name, created_at, updated_at) VALUES ('s1', '甲', 1, 1), ('s2', '乙', 1, 1)`);
    const add = db.prepare(`INSERT INTO elements (id, space_id, kind, text, data, version, updated_at, deleted, card_id)
      VALUES (?, ?, ?, ?, ?, ?, 5, ?, ?)`);
    const md = (fontSize?: number) => JSON.stringify({
      type: "embeddable", backgroundColor: "#ffffff", link: "thinkspace://card/x",
      customData: { kind: "markdown", ...(fontSize ? { fontSize } : {}) },
    });
    add.run("m1", "s1", "markdown", "# 標題\n見 [[a\\|甲]]", md(18), 3, 0, "c1");
    add.run("m2", "s2", "markdown", "# 標題\n見 [[a\\|甲]]", md(18), 2, 0, "c1");
    add.run("m3", "s1", "markdown", "刪掉的", md(), 1, 1, null);
    add.run("n1", "s1", "sticky", "便利貼", JSON.stringify({ customData: { kind: "sticky" } }), 4, 0, null);
    const revisions = () => db.prepare("SELECT id, revision FROM spaces ORDER BY id").all();
    const before = revisions() as { revision: number }[];
    migrate(db);
    const rows = db.prepare("SELECT id, kind, text, data, version, deleted FROM elements ORDER BY id").all() as
      { id: string; kind: string; text: string; data: string; version: number; deleted: number }[];
    expect(rows.map((r) => [r.id, r.kind, r.version, r.deleted])).toEqual([
      ["m1", "sticky", 4, 0], ["m2", "sticky", 3, 0], ["m3", "sticky", 2, 1], ["n1", "sticky", 4, 0],
    ]);
    expect(rows[0]!.text).toBe("# 標題\n見 [[a\\|甲]]");
    expect(JSON.parse(rows[0]!.data)).toEqual({
      type: "embeddable", backgroundColor: "#ffffff", link: "thinkspace://card/x", customData: { kind: "sticky", fontSize: 18 },
    });
    expect((revisions() as { revision: number }[]).map((r, i) => r.revision - before[i]!.revision)).toEqual([1, 1]);
    // nothing left to turn: opening again changes nothing
    const after = db.prepare("SELECT id, version FROM elements ORDER BY id").all();
    migrate(db);
    expect(db.prepare("SELECT id, version FROM elements ORDER BY id").all()).toEqual(after);
    expect(revisions().map((r) => (r as { revision: number }).revision)).toEqual(before.map((r) => r.revision + 1));
  });

  it("turns rectangle, ellipse and plain text cards into sticky notes: they are gone", () => {
    const db = openDb(":memory:");
    db.exec(`INSERT INTO spaces (id, name, created_at, updated_at) VALUES ('s1', '甲', 1, 1), ('s2', '乙', 1, 1)`);
    const add = db.prepare(`INSERT INTO elements (id, space_id, kind, text, data, version, updated_at, deleted, card_id)
      VALUES (?, ?, 'sticky', ?, ?, ?, 5, ?, ?)`);
    const shaped = (customData: Record<string, unknown>) => JSON.stringify({
      type: "embeddable", x: 10, y: 20, width: 240, height: 140, strokeColor: "transparent", backgroundColor: "transparent",
      link: "thinkspace://card/x", customData: { kind: "sticky", ...customData },
    });
    add.run("r1", "s1", "矩形", shaped({ shape: "rectangle", fill: "#caffbf", fontSize: 18 }), 3, 0, "c1");
    add.run("r2", "s2", "矩形", shaped({ shape: "rectangle", fill: "#caffbf", fontSize: 18 }), 2, 0, "c1");
    add.run("e1", "s1", "圓形", shaped({ shape: "ellipse", textAlign: "left" }), 1, 0, null);
    add.run("t1", "s1", "純文字", shaped({ shape: "text" }), 1, 1, null);
    add.run("n1", "s1", "便利貼", JSON.stringify({ backgroundColor: "#fff3a3", customData: { kind: "sticky" } }), 4, 0, null);
    const revisions = () => (db.prepare("SELECT revision FROM spaces ORDER BY id").all() as { revision: number }[]).map((r) => r.revision);
    const before = revisions();
    migrate(db);
    const rows = db.prepare("SELECT id, kind, text, data, version, deleted FROM elements ORDER BY id").all() as
      { id: string; kind: string; text: string; data: string; version: number; deleted: number }[];
    expect(rows.map((r) => [r.id, r.text, r.version, r.deleted])).toEqual([
      ["e1", "圓形", 2, 0], ["n1", "便利貼", 4, 0], ["r1", "矩形", 4, 0], ["r2", "矩形", 3, 0], ["t1", "純文字", 2, 1],
    ]);
    const data = (id: string) => JSON.parse(rows.find((r) => r.id === id)!.data);
    // its fill is its paper, its text stays centred, its place, size and font size are as they were
    expect(data("r1")).toEqual({
      type: "embeddable", x: 10, y: 20, width: 240, height: 140, strokeColor: "#bbbbbb", backgroundColor: "#caffbf",
      link: "thinkspace://card/x", customData: { kind: "sticky", fontSize: 18, textAlign: "center", verticalAlign: "middle" },
    });
    expect(data("r2")).toEqual(data("r1"));
    // no fill: a white note; an alignment it set is kept
    expect(data("e1").backgroundColor).toBe("#ffffff");
    expect(data("e1").customData).toEqual({ kind: "sticky", textAlign: "left", verticalAlign: "middle" });
    // plain text was top left, as a sticky note is
    expect(data("t1").customData).toEqual({ kind: "sticky" });
    expect(data("t1").backgroundColor).toBe("#ffffff");
    expect(data("n1")).toEqual({ backgroundColor: "#fff3a3", customData: { kind: "sticky" } });
    expect(revisions().map((r, i) => r - before[i]!)).toEqual([1, 1]);
    // nothing left to turn: opening again changes nothing
    const after = db.prepare("SELECT id, version FROM elements ORDER BY id").all();
    migrate(db);
    expect(db.prepare("SELECT id, version FROM elements ORDER BY id").all()).toEqual(after);
    expect(revisions()).toEqual(before.map((r) => r + 1));
  });

  it("uses durable pragmas on file databases", () => {
    const db = openDb(join(mkdtempSync(join(tmpdir(), "ts-")), "t.db"));
    expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(db.pragma("synchronous", { simple: true })).toBe(2); // FULL
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
  });
});
