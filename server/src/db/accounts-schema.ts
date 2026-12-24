import Database from "better-sqlite3";

/**
 * accounts.db (多帳號, docs/superpowers/specs/2026-11-13-multi-account-design.md): which accounts there are, where each
 * one's database and files are, and the hosts it answers on. Every account's own data is in its own think.db.
 * MIGRATIONS[i] upgrades it to version i + 1. Never edit a released entry; append.
 */
const ACCOUNT_MIGRATIONS: string[] = [
  `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE accounts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  db_path TEXT NOT NULL, files_dir TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE account_hosts (host TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id));
CREATE INDEX account_hosts_by_account ON account_hosts (account_id);
`,
  // v2 (Task 2): the Google account each account signs in with, bound to Google's sub (an email can change hands)
  `
ALTER TABLE accounts ADD COLUMN email TEXT;
ALTER TABLE accounts ADD COLUMN google_sub TEXT;
CREATE UNIQUE INDEX accounts_by_google_sub ON accounts (google_sub) WHERE google_sub IS NOT NULL;
`,
  // v3 (Tasks 5, 6): invites (only the token's SHA-256 is kept), when each account's owner was last seen, and an
  // account's own disk quota (NULL: the default)
  `
CREATE TABLE invites (
  id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL, host TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER, revoked_at INTEGER, account_id TEXT);
ALTER TABLE accounts ADD COLUMN seen_at INTEGER;
ALTER TABLE accounts ADD COLUMN quota_bytes INTEGER;
`,
  // v4 (the review): when each account's database was first made, so one that was is never made again empty
  `
ALTER TABLE accounts ADD COLUMN db_made_at INTEGER;
`,
];

function versionOf(db: Database.Database): number {
  const hasMeta = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
  if (!hasMeta) return 0;
  const v = db.prepare<[], { value: string }>("SELECT value FROM meta WHERE key = 'schema_version'").get();
  return v ? Number(v.value) : 0;
}

function migrateAccounts(db: Database.Database): void {
  for (let v = versionOf(db); v < ACCOUNT_MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(ACCOUNT_MIGRATIONS[v]!);
      db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)").run(String(v + 1));
    })();
  }
}

export function openAccountsDb(path: string): Database.Database {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = FULL");
  db.pragma("foreign_keys = ON");
  migrateAccounts(db);
  return db;
}
