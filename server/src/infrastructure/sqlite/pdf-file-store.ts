import type Database from "better-sqlite3";
import type { PdfFile, PdfFileStore } from "../../application/pdf-service";

type Row = { id: string; bytes: number; sha256: string; created_at: number };
const toFile = (r: Row): PdfFile => ({ id: r.id, bytes: r.bytes, sha256: r.sha256, createdAt: r.created_at });

/** ids are UUIDs (letters, digits, - and _): anything else is no file, and never reaches a query or the filesystem */
export const isPdfId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);

export function createSqlitePdfFileStore(db: Database.Database): PdfFileStore {
  const byId = db.prepare<[string], Row>("SELECT * FROM pdf_files WHERE id = ?");
  const bySha = db.prepare<[string], Row>("SELECT * FROM pdf_files WHERE sha256 = ? LIMIT 1");
  const insert = db.prepare("INSERT INTO pdf_files (id, bytes, sha256, created_at) VALUES (?, ?, ?, ?)");
  const articleOf = db.prepare<[string], string>(`SELECT id FROM articles WHERE pdf_id = ? AND deleted = 0 AND inbox_since IS NULL
    ORDER BY created_at, rowid LIMIT 1`).pluck();
  return {
    get: (id) => (isPdfId(id) ? (r => r && toFile(r))(byId.get(id)) : undefined),
    bySha: (sha) => (r => r && toFile(r))(bySha.get(sha)),
    insert: (f) => { insert.run(f.id, f.bytes, f.sha256, f.createdAt); },
    articleOf: (id) => articleOf.get(id),
  };
}
