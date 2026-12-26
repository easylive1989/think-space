import { describe, it, expect } from "vitest";
import { makeApp, login, json } from "./helpers";
import { openDb } from "../src/db/open";
import { createSqliteBookCategoryRepository } from "../src/infrastructure/sqlite/book-category-repository";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type App = ReturnType<typeof makeApp>["app"];
const send = (app: App, method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(path, body === undefined ? { method, headers: cookie ? { cookie } : {} } : { method, ...json(body, cookie) });
const names = async (app: App, cookie: string) =>
  ((await (await send(app, "GET", "/api/book-categories", undefined, cookie)).json()) as { name: string }[]).map((c) => c.name);

describe("book categories API (書庫的類型)", () => {
  it("answers visitors with the same 401 everywhere, whatever exists", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    const made = await (await send(app, "POST", "/api/book-categories", { name: "設計" }, cookie)).json();
    const bodies = new Set<string>();
    const calls: [string, string, unknown?][] = [
      ["GET", "/api/book-categories"], ["POST", "/api/book-categories", { name: "x" }],
      ["PATCH", `/api/book-categories/${made.id}`, { name: "x" }], ["PATCH", "/api/book-categories/nope", { name: "x" }],
      ["PUT", "/api/book-categories/order", { ids: [made.id] }],
      ["DELETE", `/api/book-categories/${made.id}`], ["DELETE", "/api/book-categories/nope"],
    ];
    for (const [method, path, body] of calls) {
      const res = await send(app, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    expect(await names(app, cookie)).toEqual(["設計"]);
  });

  it("lists the ones books have, adds, refuses a name taken or blank or 未分類", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    await send(app, "POST", "/api/listed-books", { title: "重構", category: "軟體工程" }, cookie);
    expect(await names(app, cookie)).toEqual(["軟體工程"]);
    const added = await send(app, "POST", "/api/book-categories", { name: " 設計 " }, cookie);
    expect(added.status).toBe(201);
    expect(await added.json()).toEqual({ id: expect.any(String), name: "設計", books: 0 });
    expect((await send(app, "POST", "/api/book-categories", { name: "設計" }, cookie)).status).toBe(409);
    expect(await (await send(app, "POST", "/api/book-categories", { name: "軟體工程" }, cookie)).json()).toEqual({ error: "category_taken" });
    expect(await (await send(app, "POST", "/api/book-categories", { name: "未分類" }, cookie)).json()).toEqual({ error: "invalid_name" });
    expect((await send(app, "POST", "/api/book-categories", { name: "  " }, cookie)).status).toBe(400);
    expect(await names(app, cookie)).toEqual(["軟體工程", "設計"]);
  });

  it("renames one with every book in it, a new version each; a name another one has is refused", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    const book = await (await send(app, "POST", "/api/listed-books", { title: "重構", category: "軟體工程" }, cookie)).json();
    await send(app, "POST", "/api/listed-books", { title: "原子習慣", category: "自我進化" }, cookie);
    const list = (await (await send(app, "GET", "/api/book-categories", undefined, cookie)).json()) as { id: string; name: string }[];
    const soft = list.find((c) => c.name === "軟體工程")!;
    const taken = await send(app, "PATCH", `/api/book-categories/${soft.id}`, { name: "自我進化" }, cookie);
    expect(taken.status).toBe(409);
    const renamed = await send(app, "PATCH", `/api/book-categories/${soft.id}`, { name: "程式設計" }, cookie);
    expect(await renamed.json()).toEqual({ id: soft.id, name: "程式設計", books: 1 });
    expect(services.listedBooks.get(book.id)).toMatchObject({ category: "程式設計", version: 2, updatedAt: book.updatedAt });
    expect((await names(app, cookie)).sort()).toEqual(["程式設計", "自我進化"].sort());
    expect((await send(app, "PATCH", "/api/book-categories/nope", { name: "x" }, cookie)).status).toBe(404);
  });

  it("keeps the order set; one that is not every category is refused", async () => {
    const { app } = makeApp();
    const cookie = await login(app);
    for (const name of ["A", "B", "C"]) await send(app, "POST", "/api/book-categories", { name }, cookie);
    const ids = ((await (await send(app, "GET", "/api/book-categories", undefined, cookie)).json()) as { id: string }[]).map((c) => c.id);
    const ordered = await send(app, "PUT", "/api/book-categories/order", { ids: [ids[2], ids[0], ids[1]] }, cookie);
    expect(((await ordered.json()) as { name: string }[]).map((c) => c.name)).toEqual(["C", "A", "B"]);
    const stale = await send(app, "PUT", "/api/book-categories/order", { ids: [ids[0], ids[1]] }, cookie);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "category_order_changed" });
    expect(await names(app, cookie)).toEqual(["C", "A", "B"]);
  });

  it("deletes one: its books have none, or another one's; a category to move to that is not there is refused", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    const a = await (await send(app, "POST", "/api/listed-books", { title: "重構", category: "軟體工程" }, cookie)).json();
    const b = await (await send(app, "POST", "/api/listed-books", { title: "原子習慣", category: "自我進化" }, cookie)).json();
    await send(app, "POST", "/api/book-categories", { name: "設計" }, cookie);
    const list = (await (await send(app, "GET", "/api/book-categories", undefined, cookie)).json()) as { id: string; name: string }[];
    const id = (name: string) => list.find((c) => c.name === name)!.id;

    expect((await send(app, "DELETE", `/api/book-categories/${id("軟體工程")}?moveTo=nope`, undefined, cookie)).status).toBe(400);
    expect((await send(app, "DELETE", `/api/book-categories/${id("軟體工程")}?moveTo=${id("軟體工程")}`, undefined, cookie)).status).toBe(400);
    expect(services.listedBooks.get(a.id)!.category).toBe("軟體工程");

    expect((await send(app, "DELETE", `/api/book-categories/${id("軟體工程")}?moveTo=${id("設計")}`, undefined, cookie)).status).toBe(204);
    expect(services.listedBooks.get(a.id)).toMatchObject({ category: "設計", version: 2 });
    expect((await send(app, "DELETE", `/api/book-categories/${id("自我進化")}`, undefined, cookie)).status).toBe(204);
    expect(services.listedBooks.get(b.id)!.category).toBeUndefined();
    expect(await names(app, cookie)).toEqual(["設計"]);
    expect((await send(app, "DELETE", "/api/book-categories/nope", undefined, cookie)).status).toBe(404);
  });
});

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
