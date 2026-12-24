import { describe, it, expect } from "vitest";
import { openDb } from "../../src/db/open";
import { createSqliteBackupStore } from "../../src/infrastructure/sqlite/backup-store";
import { createBackupService } from "../../src/application/backup-service";
import type { BackupJob, DatabaseCopies, LocalFiles, ObjectStore } from "../../src/application/backup";
import { DAY, HOUR } from "../../src/domain/backup";

class MemoryObjects implements ObjectStore {
  readonly objects = new Map<string, Uint8Array>();
  failWith: string | null = null;
  listFailWith: string | null = null;
  lists = 0;
  async put(key: string, body: Uint8Array) {
    if (this.failWith) throw new Error(this.failWith);
    this.objects.set(key, body);
  }
  async get(key: string) { return this.objects.get(key); }
  deleteFailWith: string | null = null;
  async delete(key: string) {
    if (this.deleteFailWith) throw new Error(this.deleteFailWith);
    this.objects.delete(key);
  }
  async *list() {
    this.lists++;
    if (this.listFailWith) throw new Error(this.listFailWith);
    for (const [key, body] of this.objects) yield { key, size: body.length };
  }
}

const bytes = (s: string) => new TextEncoder().encode(s);

function setup(opts: { copies?: Partial<DatabaseCopies>; missing?: string[] } = {}) {
  const db = openDb(":memory:");
  const store = createSqliteBackupStore(db);
  const objects = new MemoryObjects();
  const clock = { t: 10 * DAY };
  const files: LocalFiles = {
    async objectsOf(job: BackupJob) {
      if (opts.missing?.includes(job.id)) return undefined;
      if (job.kind === "attachment") return [{ key: `files/attachments/${job.id}`, data: bytes("a") }];
      return job.kind === "image"
        ? [{ key: `files/${job.id}.display.webp`, data: bytes("d") }, { key: `files/${job.id}.thumb.webp`, data: bytes("t") }]
        : [{ key: `files/books/${job.id}.pdf`, data: bytes("pdf") }];
    },
  };
  let probeSeen: string | null = null;
  const copies: DatabaseCopies = {
    snapshot: async () => bytes("snapshot"),
    // what Litestream brings back: the probe as it was when the backup caught up
    restoreLatest: async () => ({ probe: probeSeen }),
    ...opts.copies,
  };
  const sleeps: number[] = [];
  const backup = createBackupService({
    store, now: () => clock.t, probeWaitMs: 70_000,
    sleep: async (ms) => { sleeps.push(ms); probeSeen = store.meta("probe") ?? null; },
    r2: { objects, files, copies },
  });
  const addFile = (id: string) => db.prepare("INSERT INTO files (id, width, height, bytes, sha256, created_at) VALUES (?, 1, 1, 1, 's', 1)").run(id);
  return { db, store, objects, clock, backup, sleeps, addFile, setProbeSeen: (p: string | null) => { probeSeen = p; } };
}

describe("BackupService without R2", () => {
  it("is off and does nothing", async () => {
    const db = openDb(":memory:");
    const backup = createBackupService({ store: createSqliteBackupStore(db), now: () => 5, probeWaitMs: 0, sleep: async () => {}, r2: null });
    await backup.uploadFiles();
    await backup.daily();
    expect(backup.view()).toMatchObject({ enabled: false, problems: [] });
  });
});

describe("BackupService files", () => {
  it("uploads queued images and books to the same paths as on disk", async () => {
    const { db, objects, backup, addFile } = setup();
    addFile("img1");
    db.prepare(`INSERT INTO books (id, title, format, bytes, sha256, version, created_at, updated_at) VALUES ('b1', 't', 'pdf', 1, 'x', 1, 1, 1)`).run();
    await backup.uploadFiles();
    expect([...objects.objects.keys()].sort()).toEqual(["files/books/b1.pdf", "files/img1.display.webp", "files/img1.thumb.webp"]);
    expect(backup.view()).toMatchObject({ filesPending: 0, filesFailing: 0 });
  });

  it("retries a failed upload later, and a file not on disk yet", async () => {
    const { objects, backup, clock, addFile } = setup({ missing: ["gone"] });
    addFile("img1");
    addFile("gone");
    objects.failWith = "R2 PUT 500";
    await backup.uploadFiles();
    expect(backup.view()).toMatchObject({ filesPending: 2, fileError: expect.stringMatching(/R2 PUT 500|not on disk/) });
    objects.failWith = null;
    await backup.uploadFiles(); // not yet: backing off
    expect(objects.objects.size).toBe(0);
    clock.t += 3 * 60_000;
    await backup.uploadFiles();
    expect(objects.objects.size).toBe(2);
    expect(backup.view()).toMatchObject({ filesPending: 1, fileError: "not on disk" });
  });
});

describe("BackupService daily", () => {
  it("uploads a snapshot once a day, named by the date", async () => {
    const { objects, backup, clock, store } = setup();
    await backup.daily();
    expect(objects.objects.get("snapshots/think-1970-01-11.db")).toEqual(bytes("snapshot"));
    expect(store.meta("snapshotAt")).toBe(String(clock.t));
    objects.objects.clear();
    clock.t += DAY - 1;
    await backup.daily();
    expect(objects.objects.size).toBe(0);
    clock.t += 1;
    await backup.daily();
    expect(objects.objects.size).toBe(1);
  });

  it("records a failed snapshot and tries again an hour later", async () => {
    const { objects, backup, clock } = setup();
    objects.failWith = "R2 PUT 403";
    await backup.daily();
    expect(backup.view()).toMatchObject({ snapshotAt: null, snapshotError: "R2 PUT 403", problems: expect.arrayContaining(["snapshot_failed"]) });
    objects.failWith = null;
    clock.t += HOUR - 1;
    await backup.daily();
    expect(objects.objects.size).toBe(0);
    clock.t += 1;
    await backup.daily();
    expect(backup.view()).toMatchObject({ snapshotAt: clock.t, snapshotError: null });
  });

  it("checks the Litestream backup by restoring it and finding a change made a minute before", async () => {
    const { backup, clock, sleeps } = setup();
    await backup.daily();
    expect(sleeps).toEqual([70_000]);
    expect(backup.view()).toMatchObject({ verifiedAt: clock.t, verifyError: null, problems: [] });
  });

  it("fails the check when the restored database lacks the change, or does not restore", async () => {
    const stale = setup();
    stale.backup = createBackupService({
      store: stale.store, now: () => stale.clock.t, probeWaitMs: 70_000, sleep: async () => {},
      r2: { objects: stale.objects, files: { objectsOf: async () => [] }, copies: { snapshot: async () => bytes("s"), restoreLatest: async () => ({ probe: "old" }) } },
    });
    await stale.backup.daily();
    expect(stale.backup.view()).toMatchObject({ verifiedAt: null, verifyError: expect.stringContaining("最新"), problems: ["verify_failed"] });

    const broken = setup({ copies: { restoreLatest: async () => { throw new Error("integrity check failed"); } } });
    await broken.backup.daily();
    expect(broken.backup.view()).toMatchObject({ verifyError: "integrity check failed", problems: ["verify_failed"] });
  });

  it("stops waiting when the server shuts down", async () => {
    const { store, objects, clock } = setup();
    const controller = new AbortController();
    const backup = createBackupService({
      store, now: () => clock.t, probeWaitMs: 70_000,
      sleep: async (_ms, signal) => { controller.abort(); signal?.throwIfAborted(); },
      r2: { objects, files: { objectsOf: async () => [] }, copies: { snapshot: async () => bytes("s"), restoreLatest: async () => ({ probe: null }) } },
    });
    await backup.daily({ signal: controller.signal });
    expect(backup.view()).toMatchObject({ verifiedAt: null, verifyError: null });
  });
});

describe("BackupService now (the sync page's 立即備份)", () => {
  it("is refused without R2", async () => {
    const db = openDb(":memory:");
    const backup = createBackupService({ store: createSqliteBackupStore(db), now: () => 5, probeWaitMs: 0, sleep: async () => {}, r2: null });
    await expect(backup.now()).rejects.toMatchObject({ code: "backup_off" });
  });

  it("uploads a snapshot even when today's is done, without the 75-second check", async () => {
    const { objects, backup, clock, sleeps } = setup();
    await backup.daily();
    sleeps.length = 0;
    objects.objects.clear();
    clock.t += 5 * 60_000;
    const view = await backup.now();
    expect(objects.objects.get("snapshots/think-1970-01-11.db")).toEqual(bytes("snapshot"));
    expect(view).toMatchObject({ snapshotAt: clock.t, snapshotError: null });
    expect(sleeps).toEqual([]);
  });

  it("uploads every waiting image and book, also those backing off after a failure", async () => {
    const { objects, backup, addFile } = setup();
    for (let i = 0; i < 12; i++) addFile(`img${i}`);
    objects.failWith = "R2 PUT 500";
    await backup.uploadFiles();
    objects.failWith = null;
    const view = await backup.now();
    expect(view).toMatchObject({ filesPending: 0, filesFailing: 0 });
    expect(objects.objects.size).toBe(1 + 24);
  });

  it("says why a snapshot failed, and keeps the last good one's time", async () => {
    const { objects, backup, clock } = setup();
    await backup.daily();
    const good = clock.t;
    clock.t += 60_000;
    objects.failWith = "R2 PUT 403";
    const view = await backup.now();
    expect(view).toMatchObject({ snapshotAt: good, snapshotError: "R2 PUT 403", problems: ["snapshot_failed"] });
  });

  it("runs one at a time", async () => {
    let release!: () => void;
    const held = new Promise<void>((ok) => { release = ok; });
    const { backup } = setup({ copies: { snapshot: async () => { await held; return bytes("s"); } } });
    const first = backup.now();
    await expect(backup.now()).rejects.toMatchObject({ code: "backup_busy" });
    release();
    await first;
    await expect(backup.now()).resolves.toMatchObject({ snapshotError: null });
  });
});

describe("BackupService usage (how much the bucket holds)", () => {
  it("is not known before the first measure, and has the free 10 GB as its limit", () => {
    const { backup } = setup();
    expect(backup.view()).toMatchObject({ usage: null, usageError: null, usageLimit: 10 * 1024 ** 3 });
  });

  it("is measured with the daily run at most once an hour, after the snapshot", async () => {
    const { objects, backup, clock } = setup();
    objects.objects.set("db/0000/a.ltx", bytes("12345"));
    objects.objects.set("files/x.display.webp", bytes("12"));
    await backup.daily();
    expect(backup.view().usage).toEqual({ at: clock.t, total: 7 + 8, db: 5, snapshots: 8, files: 2, accounts: 0, other: 0 });
    expect(objects.lists).toBe(1);
    clock.t += HOUR - 1;
    await backup.daily();
    expect(objects.lists).toBe(1);
    clock.t += 1;
    await backup.daily();
    expect(objects.lists).toBe(2);
  });

  it("keeps the last numbers and says why when a measure fails, and clears the error after one works", async () => {
    const { objects, backup, clock } = setup();
    objects.objects.set("db/a", bytes("123"));
    await backup.daily();
    const first = backup.view().usage;
    clock.t += HOUR;
    objects.listFailWith = "R2 LIST: 403 AccessDenied";
    await backup.daily();
    expect(backup.view()).toMatchObject({ usage: first, usageError: "R2 LIST: 403 AccessDenied" });
    expect(backup.view().problems).toEqual([]);
    clock.t += HOUR;
    objects.listFailWith = null;
    await backup.daily();
    expect(backup.view()).toMatchObject({ usage: { at: clock.t }, usageError: null });
  });

  it("is measured again after 立即備份, even within the hour", async () => {
    const { objects, backup, clock, addFile } = setup();
    await backup.daily();
    clock.t += 60_000;
    addFile("img1");
    const view = await backup.now();
    expect(objects.lists).toBe(2);
    expect(view.usage).toMatchObject({ at: clock.t, files: 2 });
  });

  it("backs up an AI message's attachments, and removes them from R2 when their message goes", async () => {
    const { db, objects, backup, clock } = setup();
    const A = "00000000-0000-4000-8000-00000000000a";
    db.prepare(`INSERT INTO agent_jobs (id, thread_id, scope, scope_id, created_at, seq, text, status)
      VALUES ('j', 't', 'ask', 'site', 1, 1, '問', 'done')`).run();
    db.prepare("INSERT INTO agent_files (id, job_id, seq, kind, name, media_type, bytes, created_at) VALUES (?, 'j', 0, 'image', 'a.png', 'image/png', 1, 1)").run(A);
    await backup.uploadFiles();
    expect(objects.objects.has(`files/attachments/${A}`)).toBe(true);
    db.prepare("DELETE FROM agent_jobs WHERE id = 'j'").run();
    // not while the file is still on disk (its sweep has not removed it): that row would be forgotten with the file left
    await backup.uploadFiles();
    expect(objects.objects.has(`files/attachments/${A}`)).toBe(true);
    db.prepare("UPDATE file_drops SET on_disk = 0").run();
    // R2 refuses once: it is tried again
    objects.deleteFailWith = "R2 DELETE: 500";
    clock.t += HOUR;
    await backup.uploadFiles();
    expect(objects.objects.has(`files/attachments/${A}`)).toBe(true);
    objects.deleteFailWith = null;
    await backup.uploadFiles();
    expect(objects.objects.has(`files/attachments/${A}`)).toBe(false);
    expect(db.prepare("SELECT COUNT(*) AS n FROM file_drops").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM file_backups WHERE kind = 'attachment'").get()).toEqual({ n: 0 });
  });
});
