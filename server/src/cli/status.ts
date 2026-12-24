import { NOT_CARD_BOX } from "../domain/card-box";
import type Database from "better-sqlite3";
import type { BackupView } from "@think/shared";
import { createSqliteBackupStore } from "../infrastructure/sqlite/backup-store";
import { viewBackup } from "../application/backup-service";

export interface ServerStatus {
  spaces: number;
  elements: number;
  /** the backup to R2 (enabled false without it) */
  backup: BackupView;
}

/** what an operator needs to see from outside the app (deploy.sh status), read straight from the database */
export function readStatus(db: Database.Database, opts: { backupEnabled?: boolean; now?: number } = {}): ServerStatus {
  const count = (sql: string) => db.prepare(sql).pluck().get() as number;
  return {
    spaces: count(`SELECT COUNT(*) FROM spaces WHERE deleted = 0 AND ${NOT_CARD_BOX}`),
    elements: count("SELECT COUNT(*) FROM elements WHERE deleted = 0"),
    backup: viewBackup(createSqliteBackupStore(db), opts.backupEnabled ?? false, opts.now ?? Date.now()),
  };
}

// docker exec think-space node --import tsx src/cli/status.ts
if (import.meta.url === `file://${process.argv[1]}`) {
  const { openDb } = await import("../db/open");
  const db = openDb(process.env.DB_PATH || "./data/think.db");
  console.log(JSON.stringify(readStatus(db, { backupEnabled: !!process.env.R2_BUCKET }), null, 1));
}
