import type Database from "better-sqlite3";
import type { BackupJob, BackupMetaKey, BackupStore } from "../../application/backup";
import { FAILING_ATTEMPTS, NOT_ON_DISK } from "../../domain/backup";
import type { DroppedFile } from "../../domain/repositories";

/** a dropped file as file_drops keeps it: a video's or e-book's id has its format after a dot (its files are named by both) */
export function droppedFile(kind: string, id: string): DroppedFile | undefined {
  if (kind === "video" || kind === "book") {
    const dot = id.lastIndexOf(".");
    return dot > 0 ? { kind, id: id.slice(0, dot), format: id.slice(dot + 1) } : undefined;
  }
  if (kind === "image" || kind === "page" || kind === "pdf" || kind === "attachment") return { kind, id };
  return undefined;
}
export const droppedId = (file: DroppedFile) => ("format" in file ? `${file.id}.${file.format}` : file.id);

interface JobRow { kind: "image" | "book" | "video" | "page" | "pdf" | "attachment"; id: string; queued_at: number; attempts: number }

/** the backup's state: meta's backup.* keys and the file_backups queue (schema v25) */
export function createSqliteBackupStore(db: Database.Database): BackupStore {
  const getMeta = db.prepare<[string], string>("SELECT value FROM meta WHERE key = ?").pluck();
  const putMeta = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  const dropMeta = db.prepare("DELETE FROM meta WHERE key = ?");
  const due = db.prepare<[number, number], JobRow>(`SELECT kind, id, queued_at, attempts FROM file_backups
    WHERE uploaded_at IS NULL AND next_attempt_at <= ? ORDER BY next_attempt_at, queued_at LIMIT ?`);
  // only when nothing queued it again during the upload
  const done = db.prepare(`UPDATE file_backups SET uploaded_at = ?, attempts = 0, next_attempt_at = 0, last_error = NULL
    WHERE kind = ? AND id = ? AND queued_at = ?`);
  const fail = db.prepare(`UPDATE file_backups SET attempts = attempts + 1, next_attempt_at = ?, last_error = ?
    WHERE kind = ? AND id = ? AND queued_at = ? AND uploaded_at IS NULL`);
  const counts = db.prepare<[number, string], { pending: number; failing: number | null }>(`SELECT COUNT(*) AS pending,
    SUM(attempts >= ? AND last_error IS NOT ?) AS failing FROM file_backups WHERE uploaded_at IS NULL`);
  // a real failure before a file merely not on disk
  const lastError = db.prepare<[string], string>(`SELECT last_error FROM file_backups WHERE uploaded_at IS NULL AND last_error IS NOT NULL
    ORDER BY last_error = ?, attempts DESC, next_attempt_at DESC LIMIT 1`).pluck();
  const dropped = db.prepare<[number], { kind: string; id: string }>("SELECT kind, id FROM file_drops WHERE on_disk = 0 ORDER BY dropped_at LIMIT ?");
  const forget = db.prepare("DELETE FROM file_drops WHERE kind = ? AND id = ?");
  const key = (k: BackupMetaKey) => `backup.${k}`;

  return {
    meta: (k) => getMeta.get(key(k)),
    setMeta(k, value) {
      if (value === null) dropMeta.run(key(k));
      else putMeta.run(key(k), value);
    },
    dueFiles: (now, limit) => due.all(now, limit).map((r): BackupJob => ({ kind: r.kind, id: r.id, queuedAt: r.queued_at, attempts: r.attempts })),
    uploaded(job, now) { done.run(now, job.kind, job.id, job.queuedAt); },
    failed(job, error, nextAttemptAt) { fail.run(nextAttemptAt, error, job.kind, job.id, job.queuedAt); },
    droppedFiles: (limit) => dropped.all(limit).flatMap((r) => droppedFile(r.kind, r.id) ?? []),
    forgetDropped(file) { forget.run(file.kind, droppedId(file)); },
    fileCounts() {
      const c = counts.get(FAILING_ATTEMPTS, NOT_ON_DISK)!;
      return { pending: c.pending, failing: c.failing ?? 0, lastError: lastError.get(NOT_ON_DISK) ?? null };
    },
  };
}
