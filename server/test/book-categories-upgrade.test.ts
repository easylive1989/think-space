import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db/open";
import { createSqliteBookCategoryRepository } from "../src/infrastructure/sqlite/book-category-repository";

describe("book categories when the database is upgraded", () => {
  it("are the ones books had, the most books first (by name when as many)", () => {
    const path = join(mkdtempSync(join(tmpdir(), "think-cat-")), "think.db");
    const db = openDb(path);
    db.prepare("DELETE FROM book_categories").run();
    db.prepare("UPDATE meta SET value = '46' WHERE key = 'schema_version'").run();
    db.exec("DROP TABLE book_categories");
    // v48 runs again too
    db.exec("ALTER TABLE spaces DROP COLUMN kind");
    // and v49
    db.exec("ALTER TABLE api_tokens DROP COLUMN read_only");
    // and v50
    db.exec("ALTER TABLE agent_jobs DROP COLUMN within");
    // and v51
    db.exec("DROP TABLE agent_proposals");
    // and v52
    db.exec("ALTER TABLE agent_jobs DROP COLUMN source");
    // and v53
    db.exec("DROP TRIGGER agent_files_of_job; DROP TABLE agent_files; DROP TABLE file_drops");
    // and v54
    db.exec("ALTER TABLE articles DROP COLUMN deleted_at; ALTER TABLE spaces DROP COLUMN deleted_at; ALTER TABLE elements DROP COLUMN with_space");
    // and v55
    db.exec("ALTER TABLE articles DROP COLUMN brief");
    // and v56
    db.exec("DROP TABLE article_version_parts; DROP TABLE article_versions");
    // and v57
    db.exec("ALTER TABLE articles DROP COLUMN clip_note");
    // and v58
    db.exec("ALTER TABLE articles DROP COLUMN brief_sections");
    // and v59
    db.exec("DROP TABLE article_pdf_places; DROP INDEX articles_by_pdf; ALTER TABLE articles DROP COLUMN pdf_id; DROP TABLE pdf_files");
    // and v60
    db.exec("DROP TRIGGER articles_kept; ALTER TABLE articles DROP COLUMN kept_version; DROP TABLE daily_reviews; DROP TABLE day_views");
    // and v61 (its columns, and v66's, went with day_views)
    db.exec("DROP TRIGGER day_views_inbox_gone");
    // and v62
    db.exec("DROP TABLE file_unused");
    // and v63
    db.exec("DROP INDEX articles_inbox_kept; ALTER TABLE articles DROP COLUMN inbox_kept_source; ALTER TABLE articles DROP COLUMN inbox_kept_at");
    // and v64
    db.exec("ALTER TABLE agent_jobs DROP COLUMN web_search");
    // and v65
    db.exec("DROP TABLE review_chats");
    // and v67
    for (const c of ["ended_at", "asks", "input_tokens", "cached_tokens", "output_tokens"]) db.exec(`ALTER TABLE agent_jobs DROP COLUMN ${c}`);
    // and v68
    db.exec("DROP TABLE connector_calls");
    // and v69
    db.exec("DROP TABLE todos");
    const add = db.prepare(`INSERT INTO listed_books (id, title, category, percent, version, created_at, updated_at) VALUES (?, ?, ?, 0, 1, 1, 1)`);
    add.run("1", "a", "商業策略");
    add.run("2", "b", "軟體工程");
    add.run("3", "c", "軟體工程");
    add.run("4", "d", "偉人傳記");
    add.run("5", "e", null);
    db.prepare(`INSERT INTO books (id, title, format, bytes, sha256, version, created_at, updated_at, category) VALUES ('e1', 'x', 'pdf', 1, 's', 1, 1, 1, '軟體工程')`).run();
    // an e-book a book holds is that book: its own category is not the shelf's
    db.prepare(`INSERT INTO books (id, title, format, bytes, sha256, version, created_at, updated_at, category) VALUES ('e2', 'y', 'pdf', 1, 't', 1, 1, 1, '幽靈')`).run();
    db.prepare(`INSERT INTO listed_books (id, title, category, percent, version, created_at, updated_at, book_id) VALUES ('6', 'f', '商業策略', 0, 1, 1, 1, 'e2')`).run();
    db.close();
    const again = openDb(path);
    expect(again.prepare("SELECT name FROM book_categories ORDER BY position").all().map((r) => (r as { name: string }).name))
      .toEqual(["軟體工程", "商業策略", "偉人傳記"]);
    expect(createSqliteBookCategoryRepository(again).usedNames()).not.toContain("幽靈");
    // an e-book's category is renamed and taken off with the others
    const categories = createSqliteBookCategoryRepository(again);
    categories.recategorize("軟體工程", "程式設計");
    expect(again.prepare("SELECT category, version FROM books WHERE id = 'e1'").get()).toEqual({ category: "程式設計", version: 2 });
    categories.recategorize("程式設計", null);
    expect(again.prepare("SELECT category, version FROM books WHERE id = 'e1'").get()).toEqual({ category: null, version: 3 });
  });
});
