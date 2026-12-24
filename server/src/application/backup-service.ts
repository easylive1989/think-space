import type { BackupUsage, BackupView } from "@think/shared";
import { backupProblems, dueAgain, fileObjectKeys, HOUR, nextFileAttempt, NOT_ON_DISK, R2_FREE_BYTES, snapshotKey, usageOf } from "../domain/backup";
import { DomainError } from "../domain/errors";
import type { BackupJob, BackupStore, DatabaseCopies, LocalFiles, ObjectStore } from "./backup";

export interface BackupService {
  view(): BackupView;
  /** uploads the images and books queued, a few at a time (run every half minute) */
  uploadFiles(opts?: { signal?: AbortSignal }): Promise<void>;
  /** the daily snapshot and the check of the Litestream backup, when due (run every few minutes) */
  daily(opts?: { signal?: AbortSignal }): Promise<void>;
  /**
   * The sync page's 立即備份: a snapshot now (even when today's is done) and every image and book waiting, also those
   * backing off after a failure; not the check, which waits for Litestream. One at a time (backup_busy); backup_off
   * without R2. Answers the state after it, a failed snapshot's error in it.
   */
  now(): Promise<BackupView>;
}

/** what the settings page and deploy.sh status show; enabled: R2 is configured */
export function viewBackup(store: BackupStore, enabled: boolean, now: number, usageLimit: number | null = R2_FREE_BYTES): BackupView {
  if (!enabled) {
    return { enabled: false, snapshotAt: null, snapshotError: null, verifiedAt: null, verifyError: null,
      filesPending: 0, filesFailing: 0, fileError: null, problems: [], usage: null, usageError: null, usageLimit };
  }
  const num = (key: Parameters<BackupStore["meta"]>[0]) => {
    const v = store.meta(key);
    return v === undefined ? null : Number(v);
  };
  const files = store.fileCounts();
  const state = {
    since: num("since"), snapshotAt: num("snapshotAt"), snapshotError: store.meta("snapshotError") ?? null,
    verifiedAt: num("verifiedAt"), verifyError: store.meta("verifyError") ?? null, filesFailing: files.failing,
  };
  return {
    enabled: true, snapshotAt: state.snapshotAt, snapshotError: state.snapshotError, verifiedAt: state.verifiedAt,
    verifyError: state.verifyError, filesPending: files.pending, filesFailing: files.failing, fileError: files.lastError,
    problems: backupProblems(state, now),
    usage: usageSaved(store), usageError: store.meta("usageError") ?? null, usageLimit,
  };
}

function usageSaved(store: BackupStore): BackupUsage | null {
  const saved = store.meta("usage");
  if (saved === undefined) return null;
  try {
    return JSON.parse(saved) as BackupUsage;
  } catch {
    return null;
  }
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 500);
const aborted = (signal?: AbortSignal) => signal?.aborted === true;
const FILES_PER_RUN = 10;
/** at most this many files in one 立即備份; the rest go on every half minute */
const MANUAL_FILES = 500;

/**
 * The backup to R2 beside Litestream (docs/superpowers/specs/2026-11-04-r2-backup-design.md): images and books, a daily
 * snapshot, and a daily check that the Litestream backup restores and is up to date. r2 null: not configured, does nothing.
 */
export function createBackupService(deps: {
  store: BackupStore;
  now: () => number;
  /** how long the check waits for Litestream to upload the probe (its sync interval is a minute) */
  probeWaitMs: number;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  r2: { objects: ObjectStore; files: LocalFiles; copies: DatabaseCopies } | null;
  /** 多帳號: R2's free storage on the primary account's page; null on another account's (its own usage alone) */
  usageLimit?: number | null;
}): BackupService {
  const { store, now, r2 } = deps;
  const usageLimit = deps.usageLimit === undefined ? R2_FREE_BYTES : deps.usageLimit;
  const num = (key: Parameters<BackupStore["meta"]>[0]) => {
    const v = store.meta(key);
    return v === undefined ? null : Number(v);
  };

  async function upload(jobs: BackupJob[], signal?: AbortSignal) {
    if (!r2) return;
    const opts = { signal };
    for (const job of jobs) {
      if (aborted(opts.signal)) return;
      try {
        const objects = await r2.files.objectsOf(job);
        if (!objects) throw new Error(NOT_ON_DISK);
        for (const o of objects) await r2.objects.put(o.key, o.data, opts.signal);
        store.uploaded(job, now());
      } catch (err) {
        if (aborted(opts.signal)) return;
        store.failed(job, message(err), nextFileAttempt(job.attempts + 1, now()));
      }
    }
  }

  /** removes from R2 the copies of files that went (an AI message's attachments, with their thread); a failure tries again next time */
  async function removeDropped(signal?: AbortSignal) {
    if (!r2) return;
    for (const file of store.droppedFiles(FILES_PER_RUN)) {
      if (aborted(signal)) return;
      try {
        for (const key of fileObjectKeys(file.kind === "page" ? { kind: "page", id: file.id, format: "html" } : file)) await r2.objects.delete(key, signal);
        store.forgetDropped(file);
      } catch {
        if (aborted(signal)) return;
      }
    }
  }

  const uploadFiles = async (opts: { signal?: AbortSignal } = {}) => {
    await upload(store.dueFiles(now(), FILES_PER_RUN), opts.signal);
    await removeDropped(opts.signal);
  };

  async function snapshot(signal?: AbortSignal, always = false) {
    if (!r2 || (!always && !dueAgain(num("snapshotAt"), num("snapshotTriedAt"), now()))) return;
    const at = now();
    store.setMeta("snapshotTriedAt", String(at));
    try {
      await r2.objects.put(snapshotKey(at), await r2.copies.snapshot(signal), signal);
      store.setMeta("snapshotAt", String(at));
      store.setMeta("snapshotError", null);
    } catch (err) {
      if (!aborted(signal)) store.setMeta("snapshotError", message(err));
    }
  }

  /** the probe written now must come back in a copy restored after Litestream's sync interval */
  async function verify(signal?: AbortSignal) {
    if (!r2 || !dueAgain(num("verifiedAt"), num("verifyTriedAt"), now())) return;
    const at = now();
    store.setMeta("verifyTriedAt", String(at));
    const probe = `${at}`;
    store.setMeta("probe", probe);
    try {
      await deps.sleep(deps.probeWaitMs, signal);
      const restored = await r2.copies.restoreLatest(signal);
      if (restored.probe !== probe) throw new Error("還原出來的資料庫沒有最新的修改：Litestream 的備份沒有跟上");
      store.setMeta("verifiedAt", String(now()));
      store.setMeta("verifyError", null);
    } catch (err) {
      if (!aborted(signal)) store.setMeta("verifyError", message(err));
    }
  }

  /** adds up what the bucket holds: once an hour with the daily run, and after 立即備份; a failure keeps the last numbers */
  async function measure(signal?: AbortSignal, always = false) {
    if (!r2) return;
    const tried = num("usageTriedAt");
    if (!always && tried !== null && now() - tried < HOUR) return;
    store.setMeta("usageTriedAt", String(now()));
    try {
      const objects: { key: string; size: number }[] = [];
      for await (const o of r2.objects.list(signal)) objects.push(o);
      store.setMeta("usage", JSON.stringify(usageOf(objects, now())));
      store.setMeta("usageError", null);
    } catch (err) {
      if (!aborted(signal)) store.setMeta("usageError", message(err));
    }
  }

  let running = false;

  return {
    view: () => viewBackup(store, r2 !== null, now(), usageLimit),

    uploadFiles,

    async daily(opts = {}) {
      if (!r2) return;
      if (store.meta("since") === undefined) store.setMeta("since", String(now()));
      await snapshot(opts.signal);
      if (aborted(opts.signal)) return;
      await measure(opts.signal);
      if (aborted(opts.signal)) return;
      await verify(opts.signal);
    },

    async now() {
      if (!r2) throw new DomainError("backup_off");
      if (running) throw new DomainError("backup_busy");
      running = true;
      try {
        if (store.meta("since") === undefined) store.setMeta("since", String(now()));
        await snapshot(undefined, true);
        await upload(store.dueFiles(Number.MAX_SAFE_INTEGER, MANUAL_FILES));
        await removeDropped();
        await measure(undefined, true);
        return viewBackup(store, true, now(), usageLimit);
      } finally {
        running = false;
      }
    },
  };
}
