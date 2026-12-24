import { describe, it, expect } from "vitest";
import { backupProblems, dueAgain, fileObjectKeys, nextFileAttempt, snapshotKey, usageOf, DAY, HOUR } from "../../src/domain/backup";

const quiet = { since: 0, snapshotAt: null, snapshotError: null, verifiedAt: null, verifyError: null, filesFailing: 0 };

describe("backupProblems", () => {
  it("says nothing while a fresh backup has had no time to run", () => {
    expect(backupProblems(quiet, HOUR)).toEqual([]);
  });

  it("flags failures at once and silence after two days", () => {
    expect(backupProblems({ ...quiet, snapshotError: "R2 PUT 403", verifyError: "probe missing", filesFailing: 2 }, HOUR))
      .toEqual(["snapshot_failed", "verify_failed", "files_failing"]);
    expect(backupProblems(quiet, 2 * DAY + 1)).toEqual(["snapshot_stale", "verify_stale"]);
    expect(backupProblems({ ...quiet, snapshotAt: 10 * DAY, verifiedAt: 10 * DAY }, 11 * DAY)).toEqual([]);
    expect(backupProblems({ ...quiet, snapshotAt: 10 * DAY, verifiedAt: 10 * DAY }, 12 * DAY + 1)).toEqual(["snapshot_stale", "verify_stale"]);
  });
});

describe("schedule", () => {
  it("runs once a day, and an hour after a failed try", () => {
    expect(dueAgain(null, null, 5)).toBe(true);
    expect(dueAgain(0, null, DAY - 1)).toBe(false);
    expect(dueAgain(0, null, DAY)).toBe(true);
    expect(dueAgain(0, DAY, DAY + HOUR - 1)).toBe(false);
    expect(dueAgain(0, DAY, DAY + HOUR)).toBe(true);
  });

  it("waits longer after each failed upload, at most six hours", () => {
    expect(nextFileAttempt(1, 0)).toBe(2 * 60_000);
    expect(nextFileAttempt(3, 0)).toBe(8 * 60_000);
    expect(nextFileAttempt(30, 0)).toBe(6 * HOUR);
  });
});

describe("keys", () => {
  it("names a day's snapshot by its UTC date", () => {
    expect(snapshotKey(Date.UTC(2026, 10, 4, 23, 59))).toBe("snapshots/think-2026-11-04.db");
  });

  it("mirrors FILES_DIR under files/", () => {
    expect(fileObjectKeys({ kind: "image", id: "abc" })).toEqual(["files/abc.display.webp", "files/abc.thumb.webp"]);
    expect(fileObjectKeys({ kind: "book", id: "b1", format: "epub" })).toEqual(["files/books/b1.epub"]);
    expect(fileObjectKeys({ kind: "page", id: "p1", format: "html" })).toEqual(["files/pages/p1.html"]);
  });
});

describe("usageOf (what the bucket holds)", () => {
  it("adds the objects up by where they come from", () => {
    const usage = usageOf([
      { key: "db/0000/a.ltx", size: 10 }, { key: "db/0001/b.ltx", size: 5 },
      { key: "snapshots/think-2026-11-10.db", size: 100 },
      { key: "files/a.display.webp", size: 7 }, { key: "files/books/b.pdf", size: 3 },
      { key: "something-else", size: 1 },
      // 多帳號: accounts.db's Litestream backup is the site's own; the other accounts' are theirs
      { key: "accounts.db/ltx/0/1.ltx", size: 4 }, { key: "accounts/bob/think.db/ltx/0/1.ltx", size: 20 }, { key: "accounts/bob/files/c.webp", size: 2 },
      { key: "snapshots/accounts/bob/think-2026-11-10.db", size: 30 },
    ], 42);
    expect(usage).toEqual({ at: 42, total: 182, db: 19, snapshots: 100, files: 10, accounts: 52, other: 1 });
  });

  it("reads an account's own part (its prefix taken off) as the primary account's", () => {
    expect(usageOf([{ key: "think.db/ltx/0/1.ltx", size: 3 }, { key: "snapshots/think-2026-11-13.db", size: 5 }, { key: "files/x.thumb.webp", size: 1 }], 7))
      .toEqual({ at: 7, total: 9, db: 3, snapshots: 5, files: 1, accounts: 0, other: 0 });
  });

  it("is zero for an empty bucket", () => {
    expect(usageOf([], 1)).toEqual({ at: 1, total: 0, db: 0, snapshots: 0, files: 0, accounts: 0, other: 0 });
  });
});
