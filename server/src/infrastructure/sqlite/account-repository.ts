import type Database from "better-sqlite3";
import type { Account, AccountStatus } from "../../domain/account";
import type { AccountRepository } from "../../domain/repositories";

interface AccountRow {
  id: string; name: string; is_admin: number; status: AccountStatus; db_path: string; files_dir: string; created_at: number;
  email: string | null; google_sub: string | null; seen_at: number | null; quota_bytes: number | null; db_made_at: number | null;
}

export function createSqliteAccountRepository(db: Database.Database): AccountRepository {
  const rows = db.prepare<[], AccountRow>("SELECT * FROM accounts ORDER BY created_at, id");
  const hosts = db.prepare<[], { host: string; account_id: string }>("SELECT host, account_id FROM account_hosts ORDER BY host");
  const upsert = db.prepare(`
    INSERT INTO accounts (id, name, is_admin, status, db_path, files_dir, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET name = excluded.name, is_admin = excluded.is_admin, status = excluded.status,
      db_path = excluded.db_path, files_dir = excluded.files_dir`);
  const insert = db.prepare(`
    INSERT INTO accounts (id, name, is_admin, status, db_path, files_dir, created_at, email, google_sub, seen_at, quota_bytes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const dropHosts = db.prepare("DELETE FROM account_hosts WHERE account_id = ?");
  const addHost = db.prepare("INSERT INTO account_hosts (host, account_id) VALUES (?, ?)");
  const google = db.prepare("UPDATE accounts SET google_sub = ?, email = ? WHERE id = ?");
  const status = db.prepare("UPDATE accounts SET status = ? WHERE id = ?");
  const quota = db.prepare("UPDATE accounts SET quota_bytes = ? WHERE id = ?");
  const seen = db.prepare("UPDATE accounts SET seen_at = ? WHERE id = ?");
  const made = db.prepare("UPDATE accounts SET db_made_at = ? WHERE id = ? AND db_made_at IS NULL");
  return {
    all() {
      const byAccount = new Map<string, string[]>();
      for (const h of hosts.all()) byAccount.set(h.account_id, [...(byAccount.get(h.account_id) ?? []), h.host]);
      return rows.all().map((r): Account => ({
        id: r.id, name: r.name, isAdmin: r.is_admin === 1, status: r.status, dbPath: r.db_path, filesDir: r.files_dir,
        hosts: byAccount.get(r.id) ?? [], createdAt: r.created_at, googleSub: r.google_sub, email: r.email,
        seenAt: r.seen_at, quotaBytes: r.quota_bytes, dbMadeAt: r.db_made_at,
      }));
    },
    save(a) {
      upsert.run(a.id, a.name, a.isAdmin ? 1 : 0, a.status, a.dbPath, a.filesDir, a.createdAt);
    },
    create: db.transaction((a: Account) => {
      insert.run(a.id, a.name, a.isAdmin ? 1 : 0, a.status, a.dbPath, a.filesDir, a.createdAt, a.email, a.googleSub, a.seenAt, a.quotaBytes);
      for (const host of new Set(a.hosts)) addHost.run(host, a.id);
    }),
    setHosts: db.transaction((accountId: string, list: string[]) => {
      dropHosts.run(accountId);
      for (const host of new Set(list)) addHost.run(host, accountId);
    }),
    setGoogle(accountId, given) {
      google.run(given?.sub ?? null, given?.email ?? null, accountId);
    },
    setStatus(accountId, given) { status.run(given, accountId); },
    setQuota(accountId, bytes) { quota.run(bytes, accountId); },
    markSeen(accountId, at) { seen.run(at, accountId); },
    markDbMade(accountId, at) { made.run(at, accountId); },
  };
}
