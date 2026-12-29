import type Database from "better-sqlite3";
import type { EbookFormat, EbookProgress } from "@think/shared";
import type { EbookRepository } from "../../domain/repositories";
import type { Ebook } from "../../domain/ebook";
import { droppedId } from "./backup-store";
import { reindexHighlightsOf } from "./highlight-repository";

export interface EbookRow {
  id: string; title: string; author: string | null; format: EbookFormat; bytes: number; sha256: string;
  cover_file_id: string | null; progress: string | null; read_at: number | null; version: number;
  created_at: number; updated_at: number; category: string | null;
}
const BOOK_COLUMNS = "id, title, author, format, bytes, sha256, cover_file_id, progress, read_at, version, created_at, updated_at, category";

/** progress is stored as JSON; anything unreadable reads as none */
function parseProgress(json: string | null): EbookProgress | undefined {
  if (!json) return undefined;
  try {
    const p = JSON.parse(json) as EbookProgress;
    return p && typeof p === "object" && p.locator && typeof p.fraction === "number" ? p : undefined;
  } catch {
    return undefined;
  }
}

export const toEbook = (r: EbookRow): Ebook => {
  const progress = parseProgress(r.progress);
  return {
    id: r.id, title: r.title, ...(r.author ? { author: r.author } : {}), format: r.format, bytes: r.bytes, sha256: r.sha256,
    ...(r.cover_file_id ? { coverFileId: r.cover_file_id } : {}), ...(r.category ? { category: r.category } : {}),
    ...(progress ? { progress } : {}), ...(r.read_at !== null ? { readAt: r.read_at } : {}),
    version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
  };
};

export function createSqliteEbookRepository(db: Database.Database): EbookRepository {
  const all = db.prepare<[], EbookRow>(`SELECT ${BOOK_COLUMNS} FROM books WHERE deleted = 0
    ORDER BY COALESCE(read_at, created_at) DESC, rowid DESC`);
  const select = db.prepare<[string], EbookRow>(`SELECT ${BOOK_COLUMNS} FROM books WHERE id = ? AND deleted = 0`);
  const bySha = db.prepare<[string], EbookRow>(`SELECT ${BOOK_COLUMNS} FROM books WHERE sha256 = ? AND deleted = 0
    ORDER BY created_at, rowid LIMIT 1`);
  const insert = db.prepare(`INSERT INTO books (${BOOK_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const update = db.prepare(`UPDATE books SET title = ?, author = ?, cover_file_id = ?, progress = ?, read_at = ?, version = ?,
    updated_at = ?, category = ? WHERE id = ?`);
  const softDelete = db.prepare("UPDATE books SET deleted = 1, updated_at = ? WHERE id = ? AND deleted = 0");
  // bytes 0: a deleted book whose files went
  const due = db.prepare<[number], { id: string; format: EbookFormat }>("SELECT id, format FROM books WHERE deleted = 1 AND bytes > 0 AND updated_at < ?");
  const emptied = db.prepare("UPDATE books SET bytes = 0, cover_file_id = NULL WHERE id = ?");
  const unqueue = db.prepare("DELETE FROM file_backups WHERE kind = 'book' AND id = ?");
  const dropped = db.prepare("INSERT INTO file_drops (kind, id, dropped_at) VALUES ('book', ?, ?) ON CONFLICT (kind, id) DO NOTHING");
  const titleOf = db.prepare<[string], { title: string }>("SELECT title FROM books WHERE id = ?");
  const progressJson = (b: Ebook) => (b.progress ? JSON.stringify(b.progress) : null);

  return {
    list: () => all.all().map(toEbook),

    get(id) {
      const r = select.get(id);
      return r && toEbook(r);
    },

    findBySha(sha256) {
      const r = bySha.get(sha256);
      return r && toEbook(r);
    },

    add(b) {
      insert.run(b.id, b.title, b.author ?? null, b.format, b.bytes, b.sha256, b.coverFileId ?? null, progressJson(b),
        b.readAt ?? null, b.version, b.createdAt, b.updatedAt, b.category ?? null);
    },

    save(b) {
      const renamed = titleOf.get(b.id)?.title !== b.title;
      update.run(b.title, b.author ?? null, b.coverFileId ?? null, progressJson(b), b.readAt ?? null, b.version, b.updatedAt, b.category ?? null, b.id);
      // its highlights are found by its name (and only that: a page read on leaves them be)
      if (renamed) reindexHighlightsOf(db, b.id);
    },

    remove(id, now) {
      if (softDelete.run(now, id).changes === 0) return false;
      reindexHighlightsOf(db, id);
      return true;
    },

    dropFiles(deletedBefore, now) {
      const books = due.all(deletedBefore);
      for (const { id, format } of books) {
        emptied.run(id);
        unqueue.run(id);
        dropped.run(droppedId({ kind: "book", id, format }), now);
      }
      return books.length;
    },
  };
}
