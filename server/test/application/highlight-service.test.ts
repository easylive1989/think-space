import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildCard, type ElementInput, type ElementRecord } from "@think/shared";
import type Database from "better-sqlite3";
import { openDb } from "../../src/db/open";
import { createServices, type Services } from "../../src/services";
import { createFileStore } from "../../src/files/file-store";
import { createCoverImages, createDiskEbookFiles } from "../../src/infrastructure/files/ebook-files";
import { DomainError } from "../../src/domain/errors";
import { makePdf } from "../../../web/e2e/book-fixtures";

let t: number; let n: number; let db: Database.Database; let services: Services;
let bookId: string; let articleId: string; let A: string; let B: string;

beforeEach(async () => {
  t = 1000; n = 0;
  db = openDb(":memory:");
  const dir = mkdtempSync(join(tmpdir(), "think-highlights-"));
  const files = createFileStore(db, { dir, now: () => t, newId: () => `f${++n}`.padEnd(22, "x") });
  services = createServices(db, {
    now: () => t, newId: () => `i${++n}`,
    books: { files: createDiskEbookFiles(join(dir, "books")), covers: createCoverImages(files) },
  });
  A = services.spaces.create("讀書會").id;
  B = services.spaces.create("專案").id;
  bookId = (await services.books.upload({ data: makePdf({ pages: 3, title: "快思慢想" }), title: "快思慢想" })).book.id;
  articleId = services.reading.createArticle({ title: "深度工作", body: "專注是一種能力。" }).id;
});

const elementsOf = (spaceId: string) => services.canvas.open("owner", spaceId)!.elements;
const inputOf = (e: ElementRecord): ElementInput => ({ id: e.id, kind: e.kind, text: e.text, data: e.data });
const revision = (spaceId: string) => services.spaces.revision("owner", spaceId)!;
const cardRevision = (spaceId: string) =>
  db.prepare<[string], number>("SELECT card_revision FROM spaces WHERE id = ?").pluck().get(spaceId)!;
const fromBook = (extra = {}) => services.highlights.create({
  quote: "系統一快速直覺", doc: { kind: "book", id: bookId }, locator: { kind: "pdf", page: 2 }, where: "p.2", ...extra,
});

describe("HighlightService: making and listing", () => {
  it("makes a highlight in a book, named by the book and page", () => {
    const item = fromBook({ color: "green" });
    expect(item).toEqual({
      highlight: {
        id: item.highlight.id, quote: "系統一快速直覺", color: "green", doc: { kind: "book", id: bookId }, locator: { kind: "pdf", page: 2 },
        where: "p.2", version: 1, createdAt: 1000, updatedAt: 1000,
      },
      label: "快思慢想 p.2", doc: { kind: "book", id: bookId, title: "快思慢想", format: "pdf" }, placements: [],
    });
    expect(services.highlights.get(item.highlight.id)).toEqual(item);
  });

  it("lists a book's or article's highlights in the order they were made, and the newest of all", () => {
    const one = fromBook();
    t = 2000;
    const two = services.highlights.create({ quote: "專注", doc: { kind: "article", id: articleId }, locator: { kind: "article", start: 0, prefix: "", suffix: "是一" } });
    t = 3000;
    const three = fromBook({ quote: "系統二", locator: { kind: "pdf", page: 3 }, where: "p.3" });
    const typed = services.highlights.create({ quote: "紙本的字", source: "原子習慣 p.32" });
    expect(services.highlights.list(bookId).map((i) => i.highlight.id)).toEqual([one.highlight.id, three.highlight.id]);
    expect(services.highlights.list(articleId)).toEqual([two]);
    expect(two.label).toBe("深度工作");
    expect(services.highlights.recent(3).map((i) => i.highlight.id)).toEqual([typed.highlight.id, three.highlight.id, two.highlight.id]);
    expect(typed).toMatchObject({ label: "原子習慣 p.32", placements: [] });
    expect(typed.doc).toBeUndefined();
  });

  it("refuses a book or article that is not there, and a place of the wrong kind", () => {
    expect(() => services.highlights.create({ quote: "q", doc: { kind: "book", id: "nope" } })).toThrow(new DomainError("doc_not_found"));
    expect(() => services.highlights.create({ quote: "q", doc: { kind: "article", id: bookId } })).toThrow(new DomainError("doc_not_found"));
    expect(() => fromBook({ locator: { kind: "epub", cfi: "epubcfi(/6/2)" } })).toThrow(new DomainError("locator_mismatch"));
    expect(services.highlights.recent(10)).toEqual([]);
  });

  it("keeps a highlight whose book is deleted, named 已刪除", () => {
    const item = fromBook();
    services.books.delete(bookId);
    expect(services.highlights.get(item.highlight.id)).toMatchObject({
      label: "已刪除", doc: { kind: "book", id: bookId, title: "快思慢想", deleted: true },
    });
  });
});

describe("HighlightService: cards in spaces", () => {
  it("puts a highlight into a space as a card the server keeps in step", () => {
    const { highlight } = fromBook();
    const before = revision(A);
    const placed = services.highlights.place(A, highlight.id, { x: 500, y: 300 });
    expect(placed.revision).toBe(before + 1);
    expect(placed.element).toMatchObject({
      spaceId: A, kind: "quote", version: 1, cardId: highlight.id,
      text: `系統一快速直覺\n\n— [[${highlight.id}|快思慢想 p.2]]`,
      data: { x: 500 - 140, customData: { kind: "quote", sourced: true } },
    });
    expect(elementsOf(A)).toEqual([placed.element]);
    expect(services.highlights.get(highlight.id)!.placements).toEqual([{ id: placed.element.id, spaceId: A, spaceName: "讀書會" }]);
  });

  it("draws the card above the elements deleted from the space too (an open canvas still holds them)", () => {
    const gone = buildCard({ kind: "sticky", text: "刪掉的", x: 0, y: 0, index: "a5" });
    services.canvas.save(A, { upserts: [gone], deletes: [] });
    services.canvas.save(A, { upserts: [], deletes: [gone.id] });
    const placed = services.highlights.place(A, fromBook().highlight.id);
    expect((placed.element.data as { index: string }).index > "a5").toBe(true);
  });

  it("puts it into a space once", () => {
    const { highlight } = fromBook();
    services.highlights.place(A, highlight.id);
    expect(() => services.highlights.place(A, highlight.id)).toThrow(new DomainError("already_in_space"));
    expect(() => services.highlights.place(A, "nope")).toThrow(new DomainError("highlight_not_found"));
    expect(() => services.highlights.place("nope", highlight.id)).toThrow(new DomainError("space_not_found"));
    // once its card there is removed, it can go in again
    const [card] = elementsOf(A);
    services.canvas.save(A, { upserts: [], deletes: [card!.id] });
    expect(services.highlights.place(A, highlight.id).element.cardId).toBe(highlight.id);
  });

  it("changes every card when its colour changes, and tells their spaces", () => {
    const { highlight } = fromBook();
    const a = services.highlights.place(A, highlight.id).element;
    const b = services.highlights.place(B, highlight.id).element;
    const [ra, rb] = [revision(A), revision(B)];
    t = 5000;
    const result = services.highlights.edit(highlight.id, { base: 1, color: "pink" });
    expect(result).toMatchObject({ ok: true, item: { highlight: { color: "pink", version: 2, updatedAt: 5000 } } });
    for (const [space, card] of [[A, a], [B, b]] as const) {
      const now = elementsOf(space).find((e) => e.id === card.id)!;
      expect(now.version).toBe(2);
      expect(now.data).toMatchObject({ customData: { kind: "quote", color: "pink", sourced: true }, x: (card.data as { x: number }).x });
      expect(cardRevision(space)).toBe(1);
    }
    // a card changing is not a change of the canvas: open tabs swap the card in without asking to reload
    expect([revision(A), revision(B)]).toEqual([ra, rb]);
  });

  it("answers a change based on an older version with the highlight as it is", () => {
    const { highlight } = fromBook();
    services.highlights.edit(highlight.id, { base: 1, color: "blue" });
    expect(services.highlights.edit(highlight.id, { base: 1, color: "pink" })).toMatchObject({
      ok: false, conflict: { highlight: { color: "blue", version: 2 } },
    });
    expect(services.highlights.edit("nope", { base: 1, color: "pink" })).toBeUndefined();
  });

  it("rewrites the cards of one typed in by hand with its new words and source", () => {
    const { highlight } = services.highlights.create({ quote: "紙本的字", source: "原子習慣" });
    const a = services.highlights.place(A, highlight.id).element;
    expect(a.text).toBe("紙本的字\n\n— 原子習慣");
    services.highlights.edit(highlight.id, { base: 1, quote: "改過的字", source: null, doc: { kind: "book", id: bookId }, where: "p.40" });
    expect(elementsOf(A)[0]!.text).toBe(`改過的字\n\n— [[${highlight.id}|快思慢想 p.40]]`);
  });

  it("deletes every card with the highlight, and tells their spaces", () => {
    const { highlight } = fromBook();
    const a = services.highlights.place(A, highlight.id).element;
    const b = services.highlights.place(B, highlight.id).element;
    const [ra, rb] = [revision(A), revision(B)];
    const removed = services.highlights.remove(highlight.id)!;
    expect(removed.removed).toEqual([
      { spaceId: A, elementId: a.id, revision: ra + 1 }, { spaceId: B, elementId: b.id, revision: rb + 1 },
    ]);
    expect([elementsOf(A), elementsOf(B)]).toEqual([[], []]);
    expect(services.highlights.get(highlight.id)).toBeUndefined();
    expect(services.highlights.list(bookId)).toEqual([]);
    expect(services.highlights.remove(highlight.id)).toBeUndefined();
  });
});

describe("saving a canvas with a highlight's card", () => {
  it("keeps where the canvas put it, but never what it says", () => {
    const { highlight } = fromBook();
    const card = services.highlights.place(A, highlight.id).element;
    const moved = inputOf(card);
    moved.text = "改掉的字";
    moved.data = { ...(card.data as object), x: 999, customData: { kind: "quote", color: "blue" } };
    const result = services.canvas.save(A, { upserts: [moved], deletes: [], base: { [card.id]: 1 } });
    expect(result.conflicts).toEqual([]);
    const now = elementsOf(A)[0]!;
    expect(now.text).toBe(card.text);
    expect(now.data).toMatchObject({ x: 999, customData: { kind: "quote", sourced: true } });
    expect((now.data as { customData: object }).customData).not.toHaveProperty("color");
  });

  it("refuses a highlight's card the server did not make", () => {
    const { highlight } = fromBook();
    const card = services.highlights.place(A, highlight.id).element;
    const pasted = { ...inputOf(card), id: "pasted1", data: { ...(card.data as object), id: "pasted1" } };
    const result = services.canvas.save(B, { upserts: [pasted], deletes: [], base: { pasted1: 0 } });
    expect(result.conflicts).toEqual([{ id: "pasted1", version: 0, deleted: true }]);
    expect(elementsOf(B)).toEqual([]);
  });

  it("refuses bringing back a card of a deleted highlight", () => {
    const { highlight } = fromBook();
    const card = services.highlights.place(A, highlight.id).element;
    services.highlights.remove(highlight.id);
    const result = services.canvas.save(A, { upserts: [inputOf(card)], deletes: [] });
    expect(result.conflicts).toEqual([{ id: card.id, version: 2, deleted: true }]);
  });

  it("keeps a highlight's card out of sharing as a card: it cannot leave its highlight", () => {
    const { highlight } = fromBook();
    const card = services.highlights.place(A, highlight.id).element;
    expect(() => services.canvas.unshare(A, card.id)).toThrow(new DomainError("card_not_found"));
    expect(() => services.canvas.place(B, card.id)).toThrow(new DomainError("card_not_found"));
    // and a sticky note next to it saves as ever
    const note = buildCard({ kind: "sticky", text: "想法", x: 0, y: 0, index: "a0" });
    expect(services.canvas.save(A, { upserts: [note], deletes: [] }).conflicts).toEqual([]);
  });
});

describe("HighlightService: putting a highlight into an article (送到文章)", () => {
  it("adds it at the end as a blockquote whose source opens the highlight, keeping what was there as a version", () => {
    const { highlight } = fromBook();
    const note = services.reading.createArticle({ title: "讀書筆記", body: "我的想法。" });
    t = 2000;
    const put = services.highlights.putInArticle(note.id, highlight.id);
    expect(put).toMatchObject({ id: note.id, body: `我的想法。\n\n> 系統一快速直覺\n>\n> — [[${highlight.id}|快思慢想 p.2]]\n`, version: 2, updatedAt: 2000 });
    expect(services.reading.getArticle(note.id)).toMatchObject({ body: put.body, version: 2 });
    expect(services.articleHistory.list(note.id)!.map((v) => v.cause)).toEqual(["other"]);
    // again: a second quote under the first
    const again = services.highlights.putInArticle(note.id, highlight.id);
    expect(again.body.endsWith(`[[${highlight.id}|快思慢想 p.2]]\n\n> 系統一快速直覺\n>\n> — [[${highlight.id}|快思慢想 p.2]]\n`)).toBe(true);
  });

  it("refuses a missing article or highlight, and one whose words are not markdown", () => {
    const { highlight } = fromBook();
    expect(() => services.highlights.putInArticle("nope", highlight.id)).toThrow(new DomainError("article_not_found"));
    expect(() => services.highlights.putInArticle(articleId, "nope")).toThrow(new DomainError("highlight_not_found"));
    const page = services.reading.createArticle({ body: "", html: { html: "<p>x</p>" } });
    expect(() => services.highlights.putInArticle(page.id, highlight.id)).toThrow(new DomainError("html_article"));
  });
});
