/**
 * Rules of the backup to R2 (docs/superpowers/specs/2026-11-04-r2-backup-design.md): when the daily snapshot and the
 * check of the Litestream backup run, how failed uploads back off, where objects go, and what needs the owner's attention.
 */
import type { BackupProblem, BackupUsage } from "@think/shared";

export const HOUR = 3600_000;
export const DAY = 24 * HOUR;
/** no successful snapshot or check for this long: the owner is told */
const STALE_AFTER = 2 * DAY;
/** a file whose upload failed this many times counts as failing */
export const FAILING_ATTEMPTS = 3;
/**
 * the error of a file not on disk (yet): a file missing from disk comes back from R2 when it is opened.
 * Tried again with the others, but not counted as failing: nothing is wrong with the backup
 */
export const NOT_ON_DISK = "not on disk";

/** a daily task is due a day after it last succeeded, but not within an hour of its last try */
export function dueAgain(lastDone: number | null, lastTried: number | null, now: number): boolean {
  if (lastTried !== null && now - lastTried < HOUR) return false;
  return lastDone === null || now - lastDone >= DAY;
}

/** when a file whose upload failed `attempts` times is tried again: 2, 4, 8… minutes, at most six hours */
export const nextFileAttempt = (attempts: number, now: number) => now + Math.min(60_000 * 2 ** attempts, 6 * HOUR);

/** one snapshot a day, named by its UTC date (R2 deletes them after 7 days: a lifecycle rule on the bucket) */
export const snapshotKey = (now: number) => `snapshots/think-${new Date(now).toISOString().slice(0, 10)}.db`;

export type BackedUpFile =
  | { kind: "image"; id: string } | { kind: "book"; id: string; format: string } | { kind: "video"; id: string; format: string }
  | { kind: "page"; id: string; format: "html" }
  /** a PDF article's file (文件裡上傳 PDF) */
  | { kind: "pdf"; id: string }
  /** what the owner attached to an AI message (kept with its thread), named by its id alone */
  | { kind: "attachment"; id: string };

/** R2 mirrors FILES_DIR under files/ */
export function fileObjectKeys(file: BackedUpFile): string[] {
  if (file.kind === "image") return [`files/${file.id}.display.webp`, `files/${file.id}.thumb.webp`];
  if (file.kind === "attachment") return [`files/attachments/${file.id}`];
  if (file.kind === "pdf") return [`files/pdfs/${file.id}.pdf`];
  const dir = { book: "books", video: "videos", page: "pages" }[file.kind];
  return [`files/${dir}/${file.id}.${file.format}`];
}

export interface BackupState {
  /** when this server first ran with R2 configured */
  since: number | null;
  snapshotAt: number | null;
  snapshotError: string | null;
  verifiedAt: number | null;
  verifyError: string | null;
  filesFailing: number;
}

export function backupProblems(s: BackupState, now: number): BackupProblem[] {
  const problems: BackupProblem[] = [];
  const stale = (at: number | null) => {
    const from = at ?? s.since;
    return from !== null && now - from > STALE_AFTER;
  };
  if (s.snapshotError) problems.push("snapshot_failed");
  else if (stale(s.snapshotAt)) problems.push("snapshot_stale");
  if (s.verifyError) problems.push("verify_failed");
  else if (stale(s.verifiedAt)) problems.push("verify_stale");
  if (s.filesFailing > 0) problems.push("files_failing");
  return problems;
}

/** R2's free storage: 10 GB a month, a GB being 2^30 bytes */
export const R2_FREE_BYTES = 10 * 1024 ** 3;

/** where Litestream keeps a database: the primary account's think.db, accounts.db, another account's think.db */
const LITESTREAM_PREFIXES = ["db/", "accounts.db/", "think.db/"];

/**
 * the bucket's objects added up by where they come from: Litestream, snapshots, files, and (多帳號) the other accounts
 * under accounts/. An account's own listing has its prefix taken off, so its parts read the same
 */
export function usageOf(objects: Iterable<{ key: string; size: number }>, at: number): BackupUsage {
  const usage: Required<BackupUsage> = { at, total: 0, db: 0, snapshots: 0, files: 0, accounts: 0, other: 0 };
  for (const { key, size } of objects) {
    usage.total += size;
    const part = LITESTREAM_PREFIXES.some((p) => key.startsWith(p)) ? "db"
      : key.startsWith(`${ACCOUNTS_PREFIX}/`) || key.startsWith(`snapshots/${ACCOUNTS_PREFIX}/`) ? "accounts"
      : key.startsWith("snapshots/") ? "snapshots" : key.startsWith("files/") ? "files" : "other";
    usage[part] += size;
  }
  return usage;
}

/**
 * 多帳號: every account but the primary keeps its backup under accounts/<id>/ (its database and files), and its daily
 * snapshots under snapshots/accounts/<id>/, so the bucket's one lifecycle rule (snapshots/, 7 days) covers them too
 */
const ACCOUNTS_PREFIX = "accounts";
export const accountPrefix = (accountId: string) => `${ACCOUNTS_PREFIX}/${accountId}/`;
export const accountSnapshotPrefix = (accountId: string) => `snapshots/${ACCOUNTS_PREFIX}/${accountId}/`;
