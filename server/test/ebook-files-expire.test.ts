import { describe, it, expect } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db/open";
import { createServices } from "../src/services";
import { createDroppedFiles } from "../src/infrastructure/files/dropped-files";
import { createSqliteBackupStore } from "../src/infrastructure/sqlite/backup-store";

const DAY = 24 * 3600_000;
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

/** two e-books on disk, one of them with its words kept beside it */
function setup(withR2 = false) {
  const clock = { t: 100 * DAY };
  const db = openDb(":memory:");
  const dir = mkdtempSync(join(tmpdir(), "think-expire-"));
  mkdirSync(join(dir, "books"));
  let n = 0;
  const swept: Promise<void>[] = [];
  const files = createDroppedFiles(db, dir, withR2);
  const services = createServices(db, {
    now: () => clock.t, newId: () => `n${++n}`,
    droppedFiles: { sweep: () => { const p = files.sweep(); swept.push(p); return p; } },
  });
  const add = db.prepare("INSERT INTO books (id, title, format, bytes, sha256, cover_file_id, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, 1, 1)");
  add.run(A, "刪掉的", "epub", 10, "sha-a", "c".repeat(22));
  add.run(B, "留著的", "pdf", 20, "sha-b", null);
  writeFileSync(join(dir, "books", `${A}.epub`), "a");
  writeFileSync(join(dir, "books", `${A}.text.json`), "{}");
  writeFileSync(join(dir, "books", `${B}.pdf`), "b");
  const settle = async () => { await Promise.all(swept); };
  return { clock, db, dir, services, settle, onDisk: () => readdirSync(join(dir, "books")).sort() };
}

describe("a deleted e-book's files", () => {
  it("stay thirty days, then go: the file, its words, and the room they took", async () => {
    const { clock, db, services, settle, onDisk } = setup();
    services.books.delete(A);
    clock.t += 30 * DAY;
    expect(services.books.expireFiles()).toBe(0);
    await settle();
    expect(onDisk()).toEqual([`${A}.epub`, `${A}.text.json`, `${B}.pdf`]);

    clock.t += 1;
    expect(services.books.expireFiles()).toBe(1);
    await settle();
    expect(onDisk()).toEqual([`${B}.pdf`]);
    expect(db.prepare("SELECT SUM(bytes) FROM books").pluck().get()).toBe(20);
    // its cover is an image nothing names now; the title stays, for its highlights
    expect(db.prepare("SELECT title, cover_file_id FROM books WHERE id = ?").get(A)).toEqual({ title: "刪掉的", cover_file_id: null });
    // not queued for the backup any more, and nothing left to do
    expect(db.prepare("SELECT id FROM file_backups WHERE kind = 'book'").pluck().all()).toEqual([B]);
    expect(services.books.expireFiles()).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM file_drops").pluck().get()).toBe(0);
  });

  it("are left for the backup to remove from R2 once they are off the disk", async () => {
    const { clock, db, services, settle } = setup(true);
    const store = createSqliteBackupStore(db);
    services.books.delete(A);
    clock.t += 31 * DAY;
    services.books.expireFiles();
    await settle();
    expect(store.droppedFiles(10)).toEqual([{ kind: "book", id: A, format: "epub" }]);
    store.forgetDropped({ kind: "book", id: A, format: "epub" });
    expect(store.droppedFiles(10)).toEqual([]);
  });

  it("never touch a live book, however old", async () => {
    const { clock, dir, services, settle } = setup();
    clock.t += 1000 * DAY;
    expect(services.books.expireFiles()).toBe(0);
    await settle();
    expect(existsSync(join(dir, "books", `${B}.pdf`))).toBe(true);
  });
});
