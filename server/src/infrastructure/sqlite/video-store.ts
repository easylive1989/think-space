import type Database from "better-sqlite3";
import type { Video, VideoStore } from "../../application/video-service";

type Row = { id: string; format: Video["format"]; bytes: number; sha256: string; created_at: number };
const toVideo = (r: Row): Video => ({ id: r.id, format: r.format, bytes: r.bytes, sha256: r.sha256, createdAt: r.created_at });

/** ids are UUIDs: anything else is no video, and never reaches a query or the filesystem */
export const isVideoId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);

export function createSqliteVideoStore(db: Database.Database): VideoStore {
  const byId = db.prepare<[string], Row>("SELECT * FROM videos WHERE id = ?");
  const bySha = db.prepare<[string], Row>("SELECT * FROM videos WHERE sha256 = ? LIMIT 1");
  const insert = db.prepare("INSERT INTO videos (id, format, bytes, sha256, created_at) VALUES (?, ?, ?, ?, ?)");
  return {
    get: (id) => (isVideoId(id) ? (r => r && toVideo(r))(byId.get(id)) : undefined),
    bySha: (sha) => (r => r && toVideo(r))(bySha.get(sha)),
    insert: (v) => { insert.run(v.id, v.format, v.bytes, v.sha256, v.createdAt); },
  };
}
