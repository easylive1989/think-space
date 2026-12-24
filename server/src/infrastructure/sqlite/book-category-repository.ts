import type Database from "better-sqlite3";
import type { BookCategory } from "../../domain/book-category";
import type { BookCategoryRepository } from "../../domain/repositories";


export function createSqliteBookCategoryRepository(db: Database.Database): BookCategoryRepository {
  const all = db.prepare<[], BookCategory>("SELECT id, name, position FROM book_categories ORDER BY position, rowid");
  const insert = db.prepare("INSERT INTO book_categories (id, name, position) VALUES (?, ?, ?)");
  const update = db.prepare("UPDATE book_categories SET name = ?, position = ? WHERE id = ?");
  const drop = db.prepare("DELETE FROM book_categories WHERE id = ?");
  // the books on the shelf: an e-book a book holds is that book (the shelf shows the book's category, not the e-book's)
  const shelf = `SELECT category AS name, created_at FROM listed_books WHERE deleted = 0 AND category IS NOT NULL
      UNION ALL SELECT category, created_at FROM books WHERE deleted = 0 AND category IS NOT NULL
        AND id NOT IN (SELECT book_id FROM listed_books WHERE deleted = 0 AND book_id IS NOT NULL)`;
  // the earliest given first, so ones taken in at once keep an order
  const used = db.prepare<[], { name: string }>(`SELECT name FROM (${shelf}) GROUP BY name ORDER BY MIN(created_at), name`);
  const counted = db.prepare<[], { name: string; n: number }>(`SELECT name, COUNT(*) AS n FROM (${shelf}) GROUP BY name`);
  // a book's category was kept trimmed, one line (domain/book.ts, domain/ebook.ts): the same name compares equal
  const moveListed = db.prepare("UPDATE listed_books SET category = ?, version = version + 1 WHERE deleted = 0 AND category = ?");
  const moveEbooks = db.prepare("UPDATE books SET category = ?, version = version + 1 WHERE deleted = 0 AND category = ?");
  return {
    list: () => all.all(),
    add: (c) => { insert.run(c.id, c.name, c.position); },
    save: (c) => { update.run(c.name, c.position, c.id); },
    remove: (id) => { drop.run(id); },
    usedNames: () => used.all().map((r) => r.name),
    counts: () => new Map(counted.all().map((r) => [r.name, r.n])),
    recategorize(from, to) {
      moveListed.run(to, from);
      moveEbooks.run(to, from);
    },
  };
}
