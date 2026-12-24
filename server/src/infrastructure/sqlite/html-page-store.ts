import type Database from "better-sqlite3";
import type { HtmlPage, HtmlPageStore } from "../../application/html-page-service";

type Row = { id: string; title: string; bytes: number; sha256: string; created_at: number };
const toPage = (r: Row): HtmlPage => ({ id: r.id, title: r.title, bytes: r.bytes, sha256: r.sha256, createdAt: r.created_at });

/** ids are UUIDs: anything else is no page, and never reaches a query or the filesystem */
export const isHtmlPageId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);

export function createSqliteHtmlPageStore(db: Database.Database): HtmlPageStore {
  const byId = db.prepare<[string], Row>("SELECT * FROM html_pages WHERE id = ?");
  const bySha = db.prepare<[string], Row>("SELECT * FROM html_pages WHERE sha256 = ? LIMIT 1");
  const insert = db.prepare("INSERT INTO html_pages (id, title, bytes, sha256, created_at) VALUES (?, ?, ?, ?, ?)");
  return {
    get: (id) => (isHtmlPageId(id) ? (r => r && toPage(r))(byId.get(id)) : undefined),
    bySha: (sha) => (r => r && toPage(r))(bySha.get(sha)),
    insert: (p) => { insert.run(p.id, p.title, p.bytes, p.sha256, p.createdAt); },
  };
}
