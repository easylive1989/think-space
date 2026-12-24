import type Database from "better-sqlite3";
import type { Book } from "../../domain/book";
import type { BookRepository } from "../../domain/repositories";

interface Row {
  id: string; title: string; author: string | null; category: string | null; percent: number; finished_month: string | null;
  notes_article_id: string | null; version: number;
  created_at: number; updated_at: number; cover_file_id: string | null; book_id: string | null;
}
const COLUMNS = "id, title, author, category, percent, finished_month, notes_article_id, version, created_at, updated_at, cover_file_id, book_id";
// notes whose article was deleted are no notes: the book lets go of them (the next save writes that down).
// isbn and note (until 2026-12-24) are neither read nor written either: what is there stays.
// notes_space_id (a whiteboard as the notes, until 2026-11-21) is neither read nor written: what is there stays
const READ = COLUMNS
  .replace("notes_article_id", `CASE WHEN EXISTS (SELECT 1 FROM articles a WHERE a.id = listed_books.notes_article_id
  AND a.deleted = 0 AND a.inbox_since IS NULL) THEN notes_article_id END AS notes_article_id`);

const toEbook = (r: Row): Book => ({
  id: r.id, title: r.title, ...(r.author ? { author: r.author } : {}), ...(r.category ? { category: r.category } : {}),
  percent: r.percent, ...(r.finished_month ? { finishedMonth: r.finished_month } : {}),
  ...(r.notes_article_id ? { notesArticleId: r.notes_article_id } : {}),
  ...(r.cover_file_id ? { coverFileId: r.cover_file_id } : {}), ...(r.book_id ? { bookId: r.book_id } : {}), version: r.version, createdAt: r.created_at, updatedAt: r.updated_at,
});


/** books listed without a file */
export function createSqliteBookRepository(db: Database.Database): BookRepository {
  const order = "ORDER BY finished_month IS NULL, finished_month DESC, percent DESC, created_at DESC, rowid DESC";
  const all = db.prepare<[], Row>(`SELECT ${READ} FROM listed_books WHERE deleted = 0 ${order}`);
  const select = db.prepare<[string], Row>(`SELECT ${READ} FROM listed_books WHERE id = ? AND deleted = 0`);
  const insert = db.prepare(`INSERT INTO listed_books (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const update = db.prepare(`UPDATE listed_books SET title = ?, author = ?, category = ?, percent = ?, finished_month = ?,
    notes_article_id = ?, version = ?, created_at = ?, updated_at = ?, cover_file_id = ?, book_id = ? WHERE id = ?`);
    // a deleted book lets go of its e-book, which may then be linked again
  const softDelete = db.prepare("UPDATE listed_books SET deleted = 1, book_id = NULL, updated_at = ? WHERE id = ? AND deleted = 0");
  const linked = db.prepare<[string], { id: string }>("SELECT id FROM listed_books WHERE book_id = ? AND deleted = 0");
  const values = (b: Book) => [b.title, b.author ?? null, b.category ?? null, b.percent, b.finishedMonth ?? null,
    b.notesArticleId ?? null, b.version, b.createdAt, b.updatedAt, b.coverFileId ?? null, b.bookId ?? null] as const;
  return {
    list: () => all.all().map(toEbook),
    get: (id) => (r => r && toEbook(r))(select.get(id)),
    linkedTo: (bookId) => linked.get(bookId)?.id,
    add: (b) => { insert.run(b.id, ...values(b)); },
    save: (b) => { update.run(...values(b), b.id); },
    remove: (id, now) => softDelete.run(now, id).changes > 0,
  };
}
