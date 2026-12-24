/** Backup to Cloudflare R2 (docs/superpowers/specs/2026-11-04-r2-backup-design.md) */

/** what needs the owner's attention: a failure now, or no success for two days */
export type BackupProblem = "snapshot_failed" | "snapshot_stale" | "verify_failed" | "verify_stale" | "files_failing";

/** what the settings page shows (owner only) */
export interface BackupView {
  /** false: R2 is not configured on this server, so nothing is backed up at all */
  enabled: boolean;
  /** the last daily snapshot uploaded, and the error of the last try when it failed */
  snapshotAt: number | null;
  snapshotError: string | null;
  /** the last time the Litestream backup was restored and found up to date */
  verifiedAt: number | null;
  verifyError: string | null;
  /** images and books not in R2 yet; failing: tried three times or more */
  filesPending: number;
  filesFailing: number;
  fileError: string | null;
  problems: BackupProblem[];
  /** how much the R2 bucket holds, last measured (null: not yet); usageError: why the last measure failed */
  usage: BackupUsage | null;
  usageError: string | null;
  /**
   * what usage is measured against: R2's free 10 GB, in bytes. null on an account other than Paul's (多帳號): it sees
   * its own part of the bucket alone, with no free-storage bar (the bill is Paul's)
   */
  usageLimit: number | null;
}

/** the bucket's objects added up in bytes, by where they come from (at: when it was measured) */
export interface BackupUsage {
  at: number;
  total: number;
  /** Litestream's continuous backup (db/) */
  db: number;
  /** the daily snapshots (snapshots/) */
  snapshots: number;
  /** images, books and videos (files/) */
  files: number;
  /** 多帳號: the other accounts' backups (accounts/), on Paul's page only; absent in a measure from before accounts */
  accounts?: number;
  other: number;
}
