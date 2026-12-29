import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../../src/db/open";
import { createFileStore } from "../../src/files/file-store";
import { createDiskEbookFiles } from "../../src/infrastructure/files/ebook-files";
import { createDiskVideoFiles } from "../../src/infrastructure/files/video-files";
import { createDiskHtmlPageFiles } from "../../src/infrastructure/files/html-page-files";
import { createDiskLocalFiles } from "../../src/infrastructure/backup/local-files";
import { createR2FileRecovery } from "../../src/infrastructure/backup/r2-file-recovery";
import { createSqliteBackupStore } from "../../src/infrastructure/sqlite/backup-store";
import type { ObjectStore } from "../../src/application/backup";

const ID = "file000000000000000001";

function setup() {
  const db = openDb(":memory:");
  const dir = mkdtempSync(join(tmpdir(), "r2-recovery-"));
  const files = createFileStore(db, { dir, now: () => 1, newId: () => ID });
  const bookFiles = createDiskEbookFiles(join(dir, "books"));
  const objects = new Map<string, Uint8Array>();
  const store: ObjectStore = { put: async (k, b) => { objects.set(k, b); }, get: async (k) => objects.get(k), list: async function* () {}, delete: async (k) => { objects.delete(k); } };
  const local = createDiskLocalFiles(db, dir);
  const recovery = createR2FileRecovery({ db, objects: store, files, bookFiles });
  return { db, dir, files, bookFiles, objects, store, local, recovery };
}

describe("files backed up to R2", () => {
  it("reads an image's two files and a book's file from disk under R2 keys, and nothing for a missing one", async () => {
    const { db, files, bookFiles, local } = setup();
    await files.save({ display: Buffer.from("d"), thumb: Buffer.from("t"), width: 2, height: 1, sha256: "x" });
    await bookFiles.save("b1", "epub", new Uint8Array([9]));
    db.prepare(`INSERT INTO books (id, title, format, bytes, sha256, version, created_at, updated_at) VALUES ('b1', 't', 'epub', 1, 'x', 1, 1, 1)`).run();
    const image = await local.objectsOf({ kind: "image", id: ID, queuedAt: 0, attempts: 0 });
    expect(image?.map((o) => [o.key, Buffer.from(o.data).toString()])).toEqual([[`files/${ID}.display.webp`, "d"], [`files/${ID}.thumb.webp`, "t"]]);
    expect((await local.objectsOf({ kind: "book", id: "b1", queuedAt: 0, attempts: 0 }))?.map((o) => o.key)).toEqual(["files/books/b1.epub"]);
    expect(await local.objectsOf({ kind: "image", id: "file000000000000000002", queuedAt: 0, attempts: 0 })).toBeUndefined();
    expect(await local.objectsOf({ kind: "book", id: "nobook", queuedAt: 0, attempts: 0 })).toBeUndefined();
  });

  it("never sends a file that is not as long as its row says (a power cut), nor an empty one", async () => {
    const { db, dir, files, bookFiles, local } = setup();
    db.prepare(`INSERT INTO books (id, title, format, bytes, sha256, version, created_at, updated_at) VALUES ('b1', 't', 'epub', 3, 'x', 1, 1, 1)`).run();
    await bookFiles.save("b1", "epub", new Uint8Array(0));
    await expect(local.objectsOf({ kind: "book", id: "b1", queuedAt: 0, attempts: 0 })).rejects.toThrow("files/books/b1.epub 是 0 bytes，應該是 3");
    await files.save({ display: Buffer.from("d"), thumb: Buffer.from("t"), width: 2, height: 1, sha256: "x" });
    writeFileSync(join(dir, `${ID}.thumb.webp`), "");
    await expect(local.objectsOf({ kind: "image", id: ID, queuedAt: 0, attempts: 0 })).rejects.toThrow("thumb");
  });

  it("brings a lost image and book back from R2 without queueing them again", async () => {
    const first = setup();
    await first.files.save({ display: Buffer.from("d"), thumb: Buffer.from("t"), width: 2, height: 1, sha256: "x" });
    first.db.prepare(`INSERT INTO books (id, title, format, bytes, sha256, version, created_at, updated_at) VALUES ('b1', 't', 'pdf', 1, 'x', 1, 1, 1)`).run();
    await first.bookFiles.save("b1", "pdf", new Uint8Array([7]));
    const backups = createSqliteBackupStore(first.db);
    for (const job of backups.dueFiles(0, 10)) {
      for (const o of (await first.local.objectsOf(job))!) await first.store.put(o.key, o.data);
      backups.uploaded(job, 1);
    }

    // the same database, an empty disk
    const dir = mkdtempSync(join(tmpdir(), "r2-recovery-"));
    const files = createFileStore(first.db, { dir, now: () => 1 });
    const bookFiles = createDiskEbookFiles(join(dir, "books"));
    const recovery = createR2FileRecovery({ db: first.db, objects: first.store, files, bookFiles });
    expect(await files.read(ID, "display")).toBeUndefined();
    expect(await recovery.image(ID)).toBe(true);
    expect((await files.read(ID, "display"))?.toString()).toBe("d");
    expect((await files.read(ID, "thumb"))?.toString()).toBe("t");
    expect(await recovery.book("b1")).toBe(true);
    expect(await bookFiles.bytes("b1", "pdf")).toEqual(new Uint8Array([7]));
    expect(backups.dueFiles(0, 10)).toEqual([]);
  });

  it("answers false when R2 has nothing, or the id is unknown", async () => {
    const { recovery, files } = setup();
    await files.save({ display: Buffer.from("d"), thumb: Buffer.from("t"), width: 2, height: 1, sha256: "x" });
    expect(await recovery.image(ID)).toBe(false);
    expect(await recovery.image("file000000000000000009")).toBe(false);
    expect(await recovery.book("nobook")).toBe(false);
  });
});

describe("articles' videos backed up to R2", () => {
  it("queues a new video, reads its file under its R2 key, and brings it back from R2", async () => {
    const { db, dir, store, local } = setup();
    const videoFiles = createDiskVideoFiles(join(dir, "videos"));
    await videoFiles.save("v1", "mp4", new Uint8Array([1, 2, 3]));
    db.prepare("INSERT INTO videos (id, format, bytes, sha256, created_at) VALUES ('v1', 'mp4', 3, 'x', 5)").run();
    const backups = createSqliteBackupStore(db);
    const [job] = backups.dueFiles(0, 10);
    expect(job).toMatchObject({ kind: "video", id: "v1" });
    const objects = (await local.objectsOf(job!))!;
    expect(objects.map((o) => o.key)).toEqual(["files/videos/v1.mp4"]);
    for (const o of objects) await store.put(o.key, o.data);
    expect(await local.objectsOf({ kind: "video", id: "novideo", queuedAt: 0, attempts: 0 })).toBeUndefined();

    const empty = createDiskVideoFiles(join(mkdtempSync(join(tmpdir(), "r2-recovery-")), "videos"));
    const recovery = createR2FileRecovery({ db, objects: store, files: createFileStore(db, { dir, now: () => 1 }), bookFiles: createDiskEbookFiles(dir), videoFiles: empty });
    expect(await empty.size("v1", "mp4")).toBeUndefined();
    expect(await recovery.video("v1")).toBe(true);
    expect(await empty.size("v1", "mp4")).toBe(3);
    expect(await recovery.video("novideo")).toBe(false);
  });
});

describe("互動頁 backed up to R2", () => {
  it("queues a new page, reads its file under its R2 key, and brings it back from R2", async () => {
    const { db, dir, store, local } = setup();
    const pageFiles = createDiskHtmlPageFiles(join(dir, "pages"));
    await pageFiles.save("p1", new TextEncoder().encode("<p>hi</p>"));
    db.prepare("INSERT INTO html_pages (id, title, bytes, sha256, created_at) VALUES ('p1', '圖', 9, 'x', 5)").run();
    const [job] = createSqliteBackupStore(db).dueFiles(0, 10);
    expect(job).toMatchObject({ kind: "page", id: "p1" });
    const objects = (await local.objectsOf(job!))!;
    expect(objects.map((o) => o.key)).toEqual(["files/pages/p1.html"]);
    for (const o of objects) await store.put(o.key, o.data);
    expect(await local.objectsOf({ kind: "page", id: "nopage", queuedAt: 0, attempts: 0 })).toBeUndefined();

    const empty = createDiskHtmlPageFiles(join(mkdtempSync(join(tmpdir(), "r2-recovery-")), "pages"));
    const recovery = createR2FileRecovery({ db, objects: store, files: createFileStore(db, { dir, now: () => 1 }), bookFiles: createDiskEbookFiles(dir), pageFiles: empty });
    expect(await empty.read("p1")).toBeUndefined();
    expect(await recovery.page("p1")).toBe(true);
    expect(new TextDecoder().decode(await empty.read("p1"))).toBe("<p>hi</p>");
    expect(await recovery.page("nopage")).toBe(false);
  });
});
