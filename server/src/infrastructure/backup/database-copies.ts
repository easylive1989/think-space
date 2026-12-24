import type Database from "better-sqlite3";
import BetterSqlite from "better-sqlite3";
import { execFile } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { DatabaseCopies } from "../../application/backup";

const RESTORE_TIMEOUT_MS = 15 * 60_000;

// .tmp: what Litestream writes before renaming it, left behind when the restore is stopped
const removeDb = (path: string) => Promise.all(["", "-wal", "-shm", ".tmp"].map((s) => rm(`${path}${s}`, { force: true })));

/**
 * think.db's snapshot (SQLite's online backup, writes go on meanwhile) and the check of the Litestream backup: restore the
 * latest to a temporary file with Litestream's own integrity check, then read the probe from it. Temporary files live in
 * tmpDir and are removed after. litestreamConfig: what the entrypoint runs Litestream with; null when it is not running.
 */
export function createDatabaseCopies(deps: {
  db: Database.Database; dbPath: string; tmpDir: string; litestreamConfig: string | null; litestreamBin?: string;
  /** what the config needs to know (多帳號: another account's config is told which account, see restoreAccountDatabase) */
  litestreamEnv?: Record<string, string>;
}): DatabaseCopies {
  const tmp = (name: string) => join(deps.tmpDir, `${name}-${randomBytes(6).toString("hex")}.db`);
  // what a crash left behind
  try {
    for (const f of readdirSync(deps.tmpDir)) if (/^(snapshot|verify)-[0-9a-f]{12}\.db(-wal|-shm|\.tmp)?$/.test(f)) rmSync(join(deps.tmpDir, f), { force: true });
  } catch { /* no directory yet */ }

  return {
    async snapshot() {
      await mkdir(deps.tmpDir, { recursive: true });
      const path = tmp("snapshot");
      try {
        await deps.db.backup(path);
        return new Uint8Array(await readFile(path));
      } finally {
        await removeDb(path);
      }
    },

    async restoreLatest(signal) {
      if (!deps.litestreamConfig) throw new Error("Litestream 沒有在跑（LITESTREAM_CONFIG 沒有設定）");
      await mkdir(deps.tmpDir, { recursive: true });
      const path = tmp("verify");
      try {
        await new Promise<void>((resolve, reject) => {
          execFile(deps.litestreamBin ?? "litestream",
            ["restore", "-config", deps.litestreamConfig!, "-integrity-check", "full", "-o", path, deps.dbPath],
            { timeout: RESTORE_TIMEOUT_MS, signal, maxBuffer: 1 << 20, env: { ...process.env, ...deps.litestreamEnv } },
            (err, _stdout, stderr) => (err ? reject(new Error(`litestream restore: ${(stderr || err.message).trim().slice(-400)}`)) : resolve()));
        });
        const copy = new BetterSqlite(path, { readonly: true, fileMustExist: true });
        try {
          const ok = copy.prepare("PRAGMA quick_check").pluck().get();
          if (ok !== "ok") throw new Error(`還原出來的資料庫壞了：${String(ok)}`);
          const probe = copy.prepare<[], string>("SELECT value FROM meta WHERE key = 'backup.probe'").pluck().get();
          return { probe: probe ?? null };
        } finally {
          copy.close();
        }
      } finally {
        await removeDb(path);
      }
    },
  };
}

/**
 * 多帳號: what Litestream's config for one account (deploy/litestream/*-account.yml) is told: which account, and where
 * its database is. Every account but the primary is backed up under accounts/<id>/ by the replicate run's directory entry
 */
export const accountLitestreamEnv = (accountId: string, dbPath: string) => ({ ACCOUNT_ID: accountId, ACCOUNT_DB_PATH: dbPath });

/** an account's restore gives up after this (R2 not answering): its host answers 500 meanwhile, nobody else waits */
const ACCOUNT_RESTORE_TIMEOUT_MS = 5 * 60_000;

/**
 * 多帳號: an account's database that is not on disk comes back from its Litestream backup before it is opened (the
 * entrypoint does this for the primary account's and accounts.db). Nothing happens when it is on disk, or there is no
 * backup of it (a new account). Rejects when the restore fails, so the account is not opened empty over a backup that
 * is there. Runs beside the server (a child process): the other accounts' requests go on meanwhile.
 */
export async function restoreAccountDatabase(opts: {
  accountId: string; dbPath: string; litestreamConfig: string; litestreamBin?: string; timeoutMs?: number;
}): Promise<"restored" | "none" | "on_disk"> {
  if (existsSync(opts.dbPath)) return "on_disk";
  await new Promise<void>((resolve, reject) => {
    execFile(opts.litestreamBin ?? "litestream",
      ["restore", "-config", opts.litestreamConfig, "-if-db-not-exists", "-if-replica-exists", opts.dbPath],
      { timeout: opts.timeoutMs ?? ACCOUNT_RESTORE_TIMEOUT_MS, maxBuffer: 1 << 20, env: { ...process.env, ...accountLitestreamEnv(opts.accountId, opts.dbPath) } },
      (err, _stdout, stderr) => (err
        ? reject(new Error(`litestream restore of account ${opts.accountId}: ${(String(stderr).trim() || err.message).slice(-400)}`))
        : resolve()));
  });
  return existsSync(opts.dbPath) ? "restored" : "none";
}

