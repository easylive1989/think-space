import type { DroppedFile } from "../domain/repositories";
/** what the backup use case needs from outside (docs/superpowers/specs/2026-11-04-r2-backup-design.md) */

/** Cloudflare R2 (an S3 bucket); tests give a map */
export interface ObjectStore {
  put(key: string, body: Uint8Array, signal?: AbortSignal): Promise<void>;
  /** undefined when there is no such object */
  get(key: string, signal?: AbortSignal): Promise<Uint8Array | undefined>;
  /** every object in the bucket (or under prefix) with its size in bytes (to show how much it holds) */
  list(signal?: AbortSignal, prefix?: string): AsyncIterable<{ key: string; size: number }>;
  /** removes the object; nothing when there is none */
  delete(key: string, signal?: AbortSignal): Promise<void>;
}

/** an image, a book or an article's video whose file is to be uploaded */
export interface BackupJob {
  kind: "image" | "book" | "video" | "page" | "pdf" | "attachment";
  id: string;
  /** when it was queued; an upload counts only if it was not queued again meanwhile */
  queuedAt: number;
  attempts: number;
}

export type BackupMetaKey =
  | "since" | "snapshotAt" | "snapshotTriedAt" | "snapshotError" | "verifiedAt" | "verifyTriedAt" | "verifyError"
  /** written before the check waits for Litestream: the restored copy must have it */
  | "probe"
  /** the last measure of the bucket (a BackupUsage as JSON), when it was last tried and why it failed */
  | "usage" | "usageTriedAt" | "usageError";

/** the backup's state, kept in SQLite */
export interface BackupStore {
  meta(key: BackupMetaKey): string | undefined;
  setMeta(key: BackupMetaKey, value: string | null): void;
  dueFiles(now: number, limit: number): BackupJob[];
  uploaded(job: BackupJob, now: number): void;
  failed(job: BackupJob, error: string, nextAttemptAt: number): void;
  fileCounts(): { pending: number; failing: number; lastError: string | null };
  /** files that went (an AI message's attachments; the images, videos and 互動頁 of what left the trash) whose copies in R2 are to be removed */
  droppedFiles(limit: number): DroppedFile[];
  /** its copy in R2 is removed */
  forgetDropped(file: DroppedFile): void;
}

/** a job's files on this server's disk, under the keys they get in R2; undefined when they are not on disk */
export interface LocalFiles {
  objectsOf(job: BackupJob): Promise<{ key: string; data: Uint8Array }[] | undefined>;
}

/** copies of think.db */
export interface DatabaseCopies {
  /** the whole database as it is now (SQLite's online backup) */
  snapshot(signal?: AbortSignal): Promise<Uint8Array>;
  /**
   * restores the latest Litestream backup to a temporary file, checks its integrity and reads the probe it holds;
   * throws when Litestream is not running, the restore fails or the copy is damaged
   */
  restoreLatest(signal?: AbortSignal): Promise<{ probe: string | null }>;
}
