import type Database from "better-sqlite3";
import type { ApiTokenRecord } from "@think/shared";
import type { ApiTokenRepository } from "../../domain/repositories";

interface Row { id: string; name: string; created_at: number; used_at: number | null; read_only: number }
const record = (r: Row): ApiTokenRecord => ({
  id: r.id, name: r.name, createdAt: r.created_at, usedAt: r.used_at, ...(r.read_only ? { readOnly: true as const } : {}),
});
const COLUMNS = "id, name, created_at, used_at, read_only";

export function createSqliteApiTokenRepository(db: Database.Database): ApiTokenRepository {
  const list = db.prepare<[], Row>(`SELECT ${COLUMNS} FROM api_tokens ORDER BY created_at DESC, id`);
  const add = db.prepare("INSERT INTO api_tokens (id, name, token_hash, created_at, used_at, read_only) VALUES (?, ?, ?, ?, ?, ?)");
  const byHash = db.prepare<[string], Row>(`SELECT ${COLUMNS} FROM api_tokens WHERE token_hash = ?`);
  const used = db.prepare("UPDATE api_tokens SET used_at = ? WHERE id = ?");
  const remove = db.prepare("DELETE FROM api_tokens WHERE id = ?");
  return {
    list: () => list.all().map(record),
    add: (t) => { add.run(t.id, t.name, t.hash, t.createdAt, t.usedAt, t.readOnly ? 1 : 0); },
    byHash: (hash) => { const r = byHash.get(hash); return r && record(r); },
    markUsed: (id, at) => { used.run(at, id); },
    remove: (id) => remove.run(id).changes > 0,
  };
}
