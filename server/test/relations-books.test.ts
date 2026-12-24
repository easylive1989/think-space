import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ElementInput } from "@think/shared";
import { openDb } from "../src/db/open";
import { createServices, type Services } from "../src/services";
import { createRelationsReader, type RelationsReader } from "../src/infrastructure/sqlite/relations";
import { createSearcher, type Searcher } from "../src/search/search";
import { createFileStore } from "../src/files/file-store";
import { bookStorage } from "./helpers";
import { makePdf } from "../../web/e2e/book-fixtures";

const sticky = (id: string, text: string): ElementInput => ({ id, kind: "sticky", text, data: { type: "embeddable" } });

let services: Services; let r: RelationsReader; let search: Searcher;
beforeEach(async () => {
  const ids = ["pub", "book", "book2", "pas", "pas2", "art", "art2"];
  const db = openDb(":memory:");
  const filesDir = mkdtempSync(join(tmpdir(), "relations-books-"));
  const files = createFileStore(db, { dir: filesDir, now: () => 1000 });
  let t = 1000;
  services = createServices(db, { now: () => t++, newId: () => ids.shift()!, books: bookStorage({ files, filesDir }) });
  services.spaces.create("公開書");
  await services.books.upload({ data: makePdf({ pages: 3 }), title: "快思慢想", author: "康納曼" });
  await services.books.upload({ data: makePdf({ pages: 2, salt: "2" }), title: "原子習慣", author: "James Clear" });
  services.highlights.create({ quote: "系統一", doc: { kind: "book", id: "book" }, locator: { kind: "pdf", page: 12 }, where: "p.12" });
  services.highlights.create({ quote: "系統二", doc: { kind: "book", id: "book" }, locator: { kind: "pdf", page: 30 }, where: "p.30" });
  services.reading.createArticle({ title: "讀書筆記", body: "見 [[book|快思慢想]]" });
  services.canvas.save("pub", { upserts: [sticky("p1", "系統一\n\n— [[pas|快思慢想 p.12]]")], deletes: [] });
  r = createRelationsReader(db);
  search = createSearcher(db, r);
});

const bookSummary = { status: "ok", id: "book", bookId: "book", kind: "book", label: "快思慢想", format: "pdf" };
const passageSummary = {
  status: "ok", id: "pas", kind: "highlight", label: "快思慢想 p.12", color: "yellow", quote: "系統一",
  doc: { kind: "book", id: "book", format: "pdf", at: true }, placements: [],
};

describe("relations with books", () => {
  it("summarizes a book and a highlight of it for the owner only; to visitors both are just private", () => {
    expect(r.lookup(["book", "pas"], "owner")).toEqual([bookSummary, passageSummary]);
    expect(r.lookup(["book", "pas", "nope"], "visitor")).toEqual([
      { status: "private", id: "book" }, { status: "private", id: "pas" }, { status: "private", id: "nope" }]);
  });

  it("names a highlight after its book as the book is called now", () => {
    services.books.rename("book", "快思慢想（新版）", 1);
    expect(r.lookup(["pas"], "owner")).toEqual([{ ...passageSummary, label: "快思慢想（新版） p.12" }]);
  });

  it("treats a deleted book as deleted, and keeps its highlights, named 已刪除", () => {
    services.books.delete("book");
    expect(r.lookup(["book", "pas"], "owner")).toEqual([
      { status: "deleted", id: "book" }, { status: "ok", id: "pas", kind: "highlight", label: "已刪除", color: "yellow", quote: "系統一", placements: [] },
    ]);
    expect(r.lookup(["book", "pas"], "visitor")).toEqual([{ status: "private", id: "book" }, { status: "private", id: "pas" }]);
  });

  it("redacts book and highlight mentions for visitors", () => {
    expect(r.redactForViewer("[[book|快思慢想]] [[pas|快思慢想 p.12]]", "visitor")).toBe("[[book|]] [[pas|]]");
  });

  it("lists what mentions a book or any highlight of it", () => {
    expect(r.ebookRelations("book")).toEqual({
      book: bookSummary,
      mentionedBy: [
        { status: "ok", id: "art", kind: "article", label: "讀書筆記", folderPath: "" },
        { status: "ok", id: "p1", spaceId: "pub", spaceName: "公開書", kind: "sticky", label: "系統一" },
      ],
    });
    expect(r.ebookRelations("book2")).toEqual({ book: { ...bookSummary, id: "book2", bookId: "book2", label: "原子習慣" }, mentionedBy: [] });
    expect(r.ebookRelations("pas")).toBeUndefined();
    services.books.delete("book");
    expect(r.ebookRelations("book")).toBeUndefined();
  });

  it("counts a book among what a card mentions", () => {
    expect(r.relations("p1", "owner")!.mentions).toEqual([passageSummary]);
    expect(r.relations("p1", "visitor")).toBeUndefined();
  });

  it("offers books by title as mention targets, after articles and before highlights and cards", () => {
    services.reading.createArticle({ title: "快思慢想讀後", body: "" });
    services.canvas.save("pub", { upserts: [sticky("p9", "快思慢想的卡")], deletes: [] });
    expect(r.searchTargets("快思慢想", { limit: 10 }).map((t) => t.id)).toEqual(["art2", "book", "p9", "p1"]);
    // highlights by their words and where
    expect(r.searchTargets("p.12", { limit: 10 }).map((t) => t.id)).toEqual(["pas", "p1"]);
    expect(r.searchTargets("系統", { limit: 10 }).map((t) => t.id)).toEqual(["pas2", "pas", "p1"]);
    expect(r.searchTargets("", { limit: 10 }).map((t) => t.id)).not.toContain("book");
  });
});

describe("search with books", () => {
  it("finds books by title and by author, for the owner only", () => {
    expect(search.search("快思", "owner", { limit: 10 }).books).toEqual([{ book: bookSummary, author: "康納曼" }]);
    expect(search.search("james", "owner", { limit: 10 }).books.map((h) => h.book.id)).toEqual(["book2"]);
    expect(search.search("快思", "visitor", { limit: 10 }).books).toEqual([]);
  });

  it("does not find a deleted book, nor a book by its contents", () => {
    expect(search.search("系統", "owner", { limit: 10 }).books).toEqual([]);
    services.books.delete("book");
    expect(search.search("快思", "owner", { limit: 10 }).books).toEqual([]);
  });
});
