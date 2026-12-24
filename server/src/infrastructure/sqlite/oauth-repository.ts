import type Database from "better-sqlite3";
import type { OAuthClient, OAuthConnection, OAuthRepository } from "../../domain/repositories";

interface ClientRow { id: string; name: string; redirect_uris: string; created_at: number }
interface ConnectionRow {
  id: string; client_id: string; epoch: number; scope: string; access_hash: string; access_expires_at: number;
  refresh_hash: string; replaced_refresh_hash: string | null; rotated_at: number | null; created_at: number; used_at: number;
}

const toClient = (r: ClientRow): OAuthClient => ({ id: r.id, name: r.name, redirectUris: JSON.parse(r.redirect_uris), createdAt: r.created_at });
const toConnection = (r: ConnectionRow): OAuthConnection => ({
  id: r.id, clientId: r.client_id, epoch: r.epoch, scope: r.scope, accessHash: r.access_hash, accessExpiresAt: r.access_expires_at,
  refreshHash: r.refresh_hash, createdAt: r.created_at, usedAt: r.used_at,
  ...(r.replaced_refresh_hash ? { replacedRefreshHash: r.replaced_refresh_hash, rotatedAt: r.rotated_at ?? 0 } : {}),
});
const COLUMNS = "id, client_id, epoch, scope, access_hash, access_expires_at, refresh_hash, replaced_refresh_hash, rotated_at, created_at, used_at";

/** the Claude connector's clients and connections in SQLite */
export function createSqliteOAuthRepository(db: Database.Database): OAuthRepository {
  const getClient = db.prepare<[string], ClientRow>("SELECT * FROM oauth_clients WHERE id = ?");
  const byAccess = db.prepare<[string], ConnectionRow>(`SELECT ${COLUMNS} FROM oauth_connections WHERE access_hash = ?`);
  const byRefresh = db.prepare<[string, string], ConnectionRow>(
    `SELECT ${COLUMNS} FROM oauth_connections WHERE refresh_hash = ? OR replaced_refresh_hash = ?`);
  return {
    addClient(c) {
      db.prepare("INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)")
        .run(c.id, c.name, JSON.stringify(c.redirectUris), c.createdAt);
    },
    getClient: (id) => { const r = getClient.get(id); return r && toClient(r); },
    removeUnusedClients(before) {
      db.prepare("DELETE FROM oauth_clients WHERE created_at < ? AND connected_at IS NULL").run(before);
    },
    keepNewestUnusedClients(max) {
      db.prepare(`DELETE FROM oauth_clients WHERE connected_at IS NULL AND rowid NOT IN
        (SELECT rowid FROM oauth_clients WHERE connected_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT ?)`).run(max);
    },
    markConnected(clientId, at) {
      db.prepare("UPDATE oauth_clients SET connected_at = ? WHERE id = ? AND connected_at IS NULL").run(at, clientId);
    },
    addConnection(c) {
      db.prepare(`INSERT INTO oauth_connections (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`)
        .run(c.id, c.clientId, c.epoch, c.scope, c.accessHash, c.accessExpiresAt, c.refreshHash, c.createdAt, c.usedAt);
    },
    byAccessHash: (hash) => { const r = byAccess.get(hash); return r && toConnection(r); },
    byRefreshHash: (hash) => { const r = byRefresh.get(hash, hash); return r && toConnection(r); },
    rotate(id, t) {
      db.prepare(`UPDATE oauth_connections SET replaced_refresh_hash = refresh_hash, rotated_at = ?,
        access_hash = ?, access_expires_at = ?, refresh_hash = ?, used_at = ? WHERE id = ?`)
        .run(t.usedAt, t.accessHash, t.accessExpiresAt, t.refreshHash, t.usedAt, id);
    },
    touch(id, usedAt) { db.prepare("UPDATE oauth_connections SET used_at = ? WHERE id = ?").run(usedAt, id); },
    list: () => db.prepare<[], ConnectionRow & { client_name: string }>(
      `SELECT ${COLUMNS.split(", ").map((c) => `c.${c}`).join(", ")}, COALESCE(k.name, '') AS client_name
       FROM oauth_connections c LEFT JOIN oauth_clients k ON k.id = c.client_id ORDER BY c.created_at DESC, c.id`,
    ).all().map((r) => ({ ...toConnection(r), clientName: r.client_name })),
    remove: (id) => db.prepare("DELETE FROM oauth_connections WHERE id = ?").run(id).changes > 0,
  };
}
