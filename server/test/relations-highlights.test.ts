import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import type { ElementInput } from "@think/shared";
import { openDb } from "../src/db/open";
import { createServices, type Services } from "../src/services";
import { createRelationsReader, type RelationsReader } from "../src/infrastructure/sqlite/relations";
import { createSearcher, type Searcher } from "../src/search/search";
import { indexText } from "../src/search/normalize";
import { createFileStore } from "../src/files/file-store";
import { bookStorage } from "./helpers";
import { makePdf } from "../../web/e2e/book-fixtures";

const sticky = (id: string, text: string): ElementInput => ({ id, kind: "sticky", text, data: { type: "embeddable" } });

let db: Database.Database; let services: Services; let r: RelationsReader; let search: Searcher;
let book: string; let article: string; let space: string; let other: string;
let fromBook: string; let fromArticle: string; let typed: string;

beforeEach(async () => {
  let n = 0;
  db = openDb(":memory:");
  const filesDir = mkdtempSync(join(tmpdir(), "relations-highlights-"));
  const files = createFileStore(db, { dir: filesDir, now: () => 1000 });
  let t = 1000;
  services = createServices(db, { now: () => t++, newId: () => `id${++n}`, books: bookStorage({ files, filesDir }) });
  space = services.spaces.create("讀書會").id;
  other = services.spaces.create("專案").id;
  book = (await services.books.upload({ data: makePdf({ pages: 3 }), title: "快思慢想" })).book.id;
  article = services.reading.createArticle({ title: "深度工作", body: "專注是一種能力。" }).id;
  fromBook = services.highlights.create({
    quote: "系統一運作快速", color: "pink", doc: { kind: "book", id: book }, locator: { kind: "pdf", page: 4 }, where: "p.4",
  }).highlight.id;
  fromArticle = services.highlights.create({
    quote: "專注是一種能力", doc: { kind: "article", id: article }, locator: { kind: "article", start: 0, prefix: "", suffix: "。" },
  }).highlight.id;
  typed = services.highlights.create({ quote: "習慣是複利", source: "原子習慣 p.32" }).highlight.id;
  r = createRelationsReader(db);
  search = createSearcher(db, r);
});

describe("highlights in mentions", () => {
  it("summarizes a highlight with what it is from and its cards, to the owner only", () => {
    const a = services.highlights.place(space, fromBook).element;
    const b = services.highlights.place(other, fromBook).element;
    expect(r.lookup([fromBook, fromArticle, typed], "owner")).toEqual([
      {
        status: "ok", id: fromBook, kind: "highlight", label: "快思慢想 p.4", color: "pink", quote: "系統一運作快速",
        doc: { kind: "book", id: book, format: "pdf", at: true },
        placements: [{ id: a.id, spaceId: space, spaceName: "讀書會" }, { id: b.id, spaceId: other, spaceName: "專案" }],
      },
      {
        status: "ok", id: fromArticle, kind: "highlight", label: "深度工作", color: "yellow", quote: "專注是一種能力",
        doc: { kind: "article", id: article, at: true }, placements: [],
      },
      { status: "ok", id: typed, kind: "highlight", label: "原子習慣 p.32", color: "yellow", quote: "習慣是複利", placements: [] },
    ]);
    expect(r.lookup([fromBook, typed], "visitor")).toEqual([{ status: "private", id: fromBook }, { status: "private", id: typed }]);
  });

  it("gives the whole quote, as written, to a lookup with excerpts (an article draws it as a quote)", () => {
    const long = `${"上下文決定 Agent 能力。".repeat(10)}\n第二行`;
    const id = services.highlights.create({ quote: long, doc: { kind: "book", id: book }, where: "p.9" }).highlight.id;
    const [plain] = r.lookup([id], "owner");
    expect(plain).not.toHaveProperty("text");
    expect((plain as { quote: string }).quote.endsWith("…")).toBe(true);
    expect(r.lookup([id], "owner", { excerpts: true })[0]).toMatchObject({ quote: (plain as { quote: string }).quote, text: long });
    expect(r.lookup([id], "visitor", { excerpts: true })).toEqual([{ status: "private", id }]);
  });

  it("opens a typed-in highlight's book where it was left, not at a place", () => {
    const manual = services.highlights.create({ quote: "紙本", doc: { kind: "book", id: book }, where: "p.9" }).highlight.id;
    expect(r.lookup([manual], "owner")[0]).toMatchObject({ label: "快思慢想 p.9", doc: { kind: "book", id: book, at: false } });
  });

  it("names a highlight of a deleted article 已刪除, with nothing to open there", () => {
    services.reading.deleteArticle(article);
    const [summary] = r.lookup([fromArticle], "owner");
    expect(summary).toMatchObject({ status: "ok", label: "已刪除" });
    expect(summary).not.toHaveProperty("doc");
  });

  it("counts a highlight's cards, and any other card mentioning it, as mentioning its article", () => {
    const card = services.highlights.place(space, fromArticle).element;
    services.canvas.save(other, { upserts: [sticky("n1", `見 [[${fromArticle}|專注]]`)], deletes: [] });
    // (listed by element id: the card's is random)
    expect(r.articleRelations(article)!.mentionedBy.map((s) => s.id).sort()).toEqual([card.id, "n1"].sort());
  });

  it("offers highlights while writing [[, never their cards", () => {
    services.highlights.place(space, fromBook);
    services.canvas.save(space, { upserts: [sticky("n1", "系統一的筆記")], deletes: [] });
    expect(r.searchTargets("系統一", { spaceId: space, limit: 10 }).map((t) => t.id)).toEqual([fromBook, "n1"]);
    expect(r.searchTargets("原子習慣", { limit: 10 }).map((t) => t.id)).toEqual([typed]);
  });
});

describe("highlights in search", () => {
  it("finds a highlight once, by its words, its book's name or its source; never its cards", () => {
    services.highlights.place(space, fromBook);
    services.highlights.place(other, fromBook);
    const hits = search.search("系統一", "owner", { limit: 10 });
    expect(hits.highlights.map((h) => h.highlight.id)).toEqual([fromBook]);
    expect(hits.highlights[0]!.snippet.text).toBe("系統一運作快速");
    expect(hits.elements).toEqual([]);
    expect(search.search("快思慢想", "owner", { limit: 10 }).highlights.map((h) => h.highlight.id)).toEqual([fromBook]);
    expect(search.search("原子習慣", "owner", { limit: 10 }).highlights.map((h) => h.highlight.id)).toEqual([typed]);
    expect(search.search("系統一", "visitor", { limit: 10 }).highlights).toEqual([]);
  });

  it("finds a book's highlights by its new name after a rename, and no longer by its name once it is deleted", () => {
    services.books.rename(book, "思考的快與慢", 1);
    expect(search.search("思考的快與慢", "owner", { limit: 10 }).highlights.map((h) => h.highlight.id)).toEqual([fromBook]);
    expect(search.search("快思慢想", "owner", { limit: 10 }).highlights).toEqual([]);
    services.books.delete(book);
    expect(search.search("思考的快與慢", "owner", { limit: 10 }).highlights).toEqual([]);
    expect(search.search("系統一", "owner", { limit: 10 }).highlights.map((h) => h.highlight.label)).toEqual(["已刪除"]);
  });

  it("finds only highlights, by their ids, for the highlights' own search", () => {
    services.canvas.save(space, { upserts: [sticky("n1", "系統一 在便利貼上")], deletes: [] });
    expect(search.highlightIds("系統一", 10)).toEqual([fromBook]);
    expect(search.highlightIds("快思慢想", 10)).toEqual([fromBook]);
    expect(search.highlightIds("原子習慣", 10)).toEqual([typed]);
    expect(search.highlightIds("專注", 1)).toEqual([fromArticle]);
    expect(search.highlightIds("  ", 10)).toEqual([]);
    services.highlights.remove(typed);
    expect(search.highlightIds("習慣", 10)).toEqual([]);
  });

  it("leaves the highlights' index alone when a book or article is saved under the same name", () => {
    // (marked, to see whether a save writes them again)
    const norm = (id: string) => db.prepare<[string], { norm: string }>("SELECT norm FROM search_docs WHERE element_id = ?").get(id)?.norm;
    const mark = db.prepare("UPDATE search_docs SET norm = 'marked' WHERE element_id = ?");
    mark.run(fromBook); mark.run(fromArticle);
    services.books.recordProgress(book, { locator: { kind: "pdf", page: 2, offset: 0 }, fraction: 0.5 });
    services.reading.updateArticle(article, { body: "專注是一種能力。深度工作。", base: 1 });
    expect([norm(fromBook), norm(fromArticle)]).toEqual(["marked", "marked"]);
    services.books.rename(book, "思考的快與慢", 1);
    services.reading.updateArticle(article, { title: "深度專注", base: 2 });
    expect(norm(fromBook)).toContain(indexText("思考的快與慢"));
    expect(norm(fromArticle)).toContain(indexText("深度專注"));
  });

  it("forgets a deleted highlight", () => {
    services.highlights.remove(typed);
    expect(search.search("習慣", "owner", { limit: 10 }).highlights).toEqual([]);
  });
});
