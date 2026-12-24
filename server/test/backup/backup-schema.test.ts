import { describe, it, expect } from "vitest";
import Database from "better-sqlite3";
import { openDb } from "../../src/db/open";
import { MIGRATIONS, migrate } from "../../src/db/schema";
import { createSqliteBackupStore } from "../../src/infrastructure/sqlite/backup-store";

const insertFile = (db: Database.Database, id: string, sha = "s") => db.prepare(`INSERT INTO files (id, width, height, bytes, sha256, created_at)
  VALUES (?, 1, 1, 1, ?, 5) ON CONFLICT (id) DO UPDATE SET sha256 = excluded.sha256`).run(id, sha);
const insertBook = (db: Database.Database, id: string) => db.prepare(`INSERT INTO books (id, title, author, format, bytes, sha256,
  cover_file_id, progress, read_at, version, created_at, updated_at) VALUES (?, 't', NULL, 'pdf', 1, 'x', NULL, NULL, NULL, 1, 7, 7)`).run(id);

describe("file_backups (schema v25)", () => {
  it("queues the images and books already there when the database upgrades", () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    for (let v = 0; v < MIGRATIONS.length - 1; v++) {
      const step = MIGRATIONS[v]!;
      if (typeof step === "string") db.exec(step); else step(db);
    }
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)").run(String(MIGRATIONS.length - 1));
    insertFile(db, "img1");
    insertBook(db, "book1");
    migrate(db);
    const store = createSqliteBackupStore(db);
    expect(store.dueFiles(0, 10).map((j) => `${j.kind}:${j.id}`).sort()).toEqual(["book:book1", "image:img1"]);
  });

  it("queues every new image and book, and an image whose content changes", () => {
    const db = openDb(":memory:");
    const store = createSqliteBackupStore(db);
    insertFile(db, "img1");
    insertBook(db, "book1");
    const jobs = store.dueFiles(0, 10);
    expect(jobs.map((j) => `${j.kind}:${j.id}`).sort()).toEqual(["book:book1", "image:img1"]);
    for (const j of jobs) store.uploaded(j, 100);
    expect(store.dueFiles(0, 10)).toEqual([]);
    insertFile(db, "img1"); // the same content again: nothing to upload
    expect(store.dueFiles(0, 10)).toEqual([]);
    insertFile(db, "img1", "other");
    expect(store.dueFiles(0, 10).map((j) => j.id)).toEqual(["img1"]);
  });

  it("keeps a job queued when it was queued again during the upload", () => {
    const db = openDb(":memory:");
    const store = createSqliteBackupStore(db);
    insertFile(db, "img1");
    const [job] = store.dueFiles(0, 10);
    db.prepare("UPDATE file_backups SET queued_at = queued_at + 1").run();
    store.uploaded(job!, 100);
    expect(store.dueFiles(0, 10).map((j) => j.id)).toEqual(["img1"]);
  });

  it("backs failed uploads off and counts the ones failing again and again", () => {
    const db = openDb(":memory:");
    const store = createSqliteBackupStore(db);
    insertFile(db, "img1");
    const [job] = store.dueFiles(0, 10);
    store.failed(job!, "R2 PUT 500", 1000);
    expect(store.dueFiles(999, 10)).toEqual([]);
    expect(store.dueFiles(1000, 10)).toHaveLength(1);
    expect(store.fileCounts()).toEqual({ pending: 1, failing: 0, lastError: "R2 PUT 500" });
    store.failed(store.dueFiles(1000, 10)[0]!, "R2 PUT 500", 2000);
    store.failed(store.dueFiles(2000, 10)[0]!, "R2 PUT 503", 3000);
    expect(store.fileCounts()).toEqual({ pending: 1, failing: 1, lastError: "R2 PUT 503" });
  });

  it("does not count a file that is not on disk as failing", () => {
    const db = openDb(":memory:");
    const store = createSqliteBackupStore(db);
    insertFile(db, "img1");
    for (let t = 0; t < 5; t++) store.failed(store.dueFiles(t * 1000, 10)[0]!, "not on disk", (t + 1) * 1000);
    expect(store.fileCounts()).toEqual({ pending: 1, failing: 0, lastError: "not on disk" });
  });

  it("keeps the backup's state in meta", () => {
    const store = createSqliteBackupStore(openDb(":memory:"));
    expect(store.meta("snapshotAt")).toBeUndefined();
    store.setMeta("snapshotAt", "5");
    expect(store.meta("snapshotAt")).toBe("5");
    store.setMeta("snapshotAt", null);
    expect(store.meta("snapshotAt")).toBeUndefined();
  });
});
