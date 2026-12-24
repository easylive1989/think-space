import { describe, it, expect, beforeEach } from "vitest";
import { buildCard, buildFrame, sameSharedContent, type ElementInput, type ElementRecord } from "@think/shared";
import type Database from "better-sqlite3";
import { openDb } from "../../src/db/open";
import { createServices, type Services } from "../../src/services";
import { createRelationsReader } from "../../src/infrastructure/sqlite/relations";
import { createSearcher } from "../../src/search/search";
import { DomainError } from "../../src/domain/errors";

let t: number; let n: number; let services: Services; let db: Database.Database;
beforeEach(() => {
  t = 1000; n = 0;
  db = openDb(":memory:");
  services = createServices(db, { now: () => t, newId: () => `s${++n}` });
  services.spaces.create("A"); services.spaces.create("B"); services.spaces.create("C");
});

const note = (text: string, x = 0): ElementInput => buildCard({ kind: "sticky", text, x, y: 0, index: "a0" });
const elementsOf = (spaceId: string) => services.canvas.open("owner", spaceId)!.elements;
const one = (spaceId: string, id: string) => elementsOf(spaceId).find((e) => e.id === id)!;
const inputOf = (e: ElementRecord): ElementInput => ({ id: e.id, kind: e.kind, text: e.text, data: e.data });
const cardRevision = (spaceId: string) =>
  db.prepare<[string], number>("SELECT card_revision FROM spaces WHERE id = ?").pluck().get(spaceId)!;

/** a card in A, put into B; returns both copies */
function shared(text = "共用的想法") {
  const source = note(text);
  services.canvas.save("s1", { upserts: [source], deletes: [] });
  const placed = services.canvas.place("s2", source.id);
  return { a: one("s1", source.id), b: placed.element };
}

describe("putting a card into another space", () => {
  it("draws the copy above the elements deleted there too (an open canvas still holds them)", () => {
    const gone = buildCard({ kind: "sticky", text: "刪掉的", x: 0, y: 0, index: "a5" });
    services.canvas.save("s2", { upserts: [gone], deletes: [] });
    services.canvas.save("s2", { upserts: [], deletes: [gone.id] });
    const source = note("想法");
    services.canvas.save("s1", { upserts: [source], deletes: [] });
    expect((services.canvas.place("s2", source.id).element.data as { index: string }).index > "a5").toBe(true);
  });

  it("makes a copy there, and both copies share the card", () => {
    const source = note("想法");
    services.canvas.save("s1", { upserts: [source], deletes: [] });
    const before = services.spaces.revision("owner", "s2")!;
    const placed = services.canvas.place("s2", source.id);
    expect(placed.element).toMatchObject({ spaceId: "s2", kind: "sticky", text: "想法", version: 1, cardId: expect.any(String) });
    expect(placed.element.id).not.toBe(source.id);
    expect([source.id, placed.element.id]).not.toContain(placed.element.cardId);
    expect(placed.revision).toBe(before + 1);
    expect(elementsOf("s2")).toEqual([placed.element]);
    expect(one("s1", source.id)).toMatchObject({ cardId: placed.element.cardId, version: 1 });
    expect(sameSharedContent(placed.element, source)).toBe(true);
  });

  it("joins a card that is already shared", () => {
    const { a, b } = shared();
    const c = services.canvas.place("s3", b.id).element;
    expect([b.cardId, c.cardId]).toEqual([a.cardId, a.cardId]);
  });

  it("centres the copy on the given point", () => {
    const source = note("想法");
    services.canvas.save("s1", { upserts: [source], deletes: [] });
    const placed = services.canvas.place("s2", source.id, { x: 1000, y: 1000 });
    expect(placed.element.data).toMatchObject({ x: 900, y: 900 });
  });

  it("indexes the copy for search", () => {
    const { b } = shared("獨特的句子在這裡");
    const searcher = createSearcher(db, createRelationsReader(db));
    const [hit] = searcher.search("獨特的句子", "owner", { limit: 20 }).elements;
    expect(hit!.element).toMatchObject({ placements: [expect.anything(), expect.objectContaining({ id: b.id })] });
    expect(db.prepare("SELECT 1 FROM search_docs WHERE element_id = ?").get(b.id)).toBeDefined();
  });

  it("refuses a space that shows the card already, and what is not a live card", () => {
    const { a, b } = shared();
    expect(() => services.canvas.place("s2", a.id)).toThrowError(new DomainError("already_in_space"));
    expect(() => services.canvas.place("s1", b.id)).toThrowError(new DomainError("already_in_space"));
    expect(() => services.canvas.place("s3", "nope")).toThrowError(new DomainError("card_not_found"));
    const frame = buildFrame({ name: "框", x: 0, y: 0, width: 10, height: 10, index: "a1" });
    services.canvas.save("s1", { upserts: [frame], deletes: [] });
    expect(() => services.canvas.place("s3", frame.id)).toThrowError(new DomainError("card_not_found"));
    services.canvas.save("s1", { upserts: [], deletes: [a.id] });
    expect(() => services.canvas.place("s3", a.id)).toThrowError(new DomainError("card_not_found"));
    expect(() => services.canvas.place("zzz", b.id)).toThrowError(new DomainError("space_not_found"));
  });

  it("can put the card back into a space whose copy was deleted", () => {
    const { a, b } = shared();
    services.canvas.save("s2", { upserts: [], deletes: [b.id] });
    expect(services.canvas.place("s2", a.id).element.cardId).toBe(b.cardId);
  });
});

describe("writing to a shared card", () => {
  it("rewrites the other copies' text, leaving where they sit", () => {
    const { a, b } = shared("舊的");
    const moved = { ...inputOf(b), data: { ...(b.data as object), x: 777 } };
    services.canvas.save("s2", { upserts: [moved], deletes: [], base: { [b.id]: 1 } });
    const result = services.canvas.save("s1", { upserts: [{ ...inputOf(a), text: "新的" }], deletes: [], base: { [a.id]: 1 } });
    expect(result.conflicts).toEqual([]);
    const copy = one("s2", b.id);
    expect(copy).toMatchObject({ text: "新的", version: 3, cardId: a.cardId });
    expect(copy.data).toMatchObject({ x: 777 });
  });

  it("tells the other spaces their cards changed, without moving their revision", () => {
    const { a } = shared();
    const revB = services.spaces.revision("owner", "s2")!;
    const cardsB = cardRevision("s2");
    const revA = services.spaces.revision("owner", "s1")!;
    const result = services.canvas.save("s1", { upserts: [{ ...inputOf(a), text: "改" }], deletes: [] });
    expect(result.revision).toBe(revA + 1);
    expect(services.spaces.revision("owner", "s2")).toBe(revB);
    expect(cardRevision("s2")).toBe(cardsB + 1);
    expect(cardRevision("s1")).toBe(0);
  });

  it("changes nothing elsewhere when a copy only moved", () => {
    const { a, b } = shared();
    const cardsB = cardRevision("s2");
    services.canvas.save("s1", { upserts: [{ ...inputOf(a), data: { ...(a.data as object), x: 50, width: 900 } }], deletes: [] });
    expect(one("s2", b.id).version).toBe(1);
    expect(cardRevision("s2")).toBe(cardsB);
  });

  it("refuses a write based on a copy that was rewritten meanwhile", () => {
    const { a, b } = shared();
    services.canvas.save("s1", { upserts: [{ ...inputOf(a), text: "A 改的" }], deletes: [], base: { [a.id]: 1 } });
    const late = services.canvas.save("s2", { upserts: [{ ...inputOf(b), text: "B 改的" }], deletes: [], base: { [b.id]: 1 } });
    expect(late.conflicts).toEqual([{ id: b.id, version: 2, deleted: false }]);
    expect(one("s1", a.id).text).toBe("A 改的");
    expect(one("s2", b.id).text).toBe("A 改的");
  });

  it("keeps the search index in step", () => {
    const { a, b } = shared("原本的文字");
    services.canvas.save("s1", { upserts: [{ ...inputOf(a), text: "換成別的說法" }], deletes: [] });
    const searcher = createSearcher(db, createRelationsReader(db));
    const norm = db.prepare<[string], string>("SELECT norm FROM search_docs WHERE element_id = ?").pluck();
    expect(norm.get(b.id)).toBe(norm.get(a.id));
    expect(searcher.search("別的說法", "owner", { limit: 20 }).elements).toHaveLength(1);
    expect(searcher.search("原本的文字", "owner", { limit: 20 }).elements).toEqual([]);
  });

  it("records the copies' new mentions", () => {
    const { a, b } = shared();
    services.canvas.save("s1", { upserts: [{ ...inputOf(a), text: "見 [[s3|C]]" }], deletes: [] });
    const relations = createRelationsReader(db);
    const from = relations.mentionedBy("s3", "owner")!.map((m) => m.id);
    expect(from).toEqual(expect.arrayContaining([expect.stringMatching(new RegExp(`^(${a.id}|${b.id})$`))]));
    const links = db.prepare<[string], string>("SELECT to_id FROM element_links WHERE from_id = ?").pluck().all(b.id);
    expect(links).toEqual(["s3"]);
  });

  it("rewrites a deleted copy too, so restoring it later is refused instead of bringing old text back", () => {
    const { a, b } = shared("一開始");
    const deleted = services.canvas.save("s2", { upserts: [], deletes: [b.id], base: { [b.id]: 1 } });
    expect(deleted.versions[b.id]).toBe(2);
    services.canvas.save("s1", { upserts: [{ ...inputOf(a), text: "後來改了" }], deletes: [] });
    expect(cardRevision("s2")).toBe(0);
    // an undo in B restores the copy it deleted, based on the version its delete returned
    const restore = services.canvas.save("s2", { upserts: [inputOf(b)], deletes: [], base: { [b.id]: 2 } });
    expect(restore.conflicts).toEqual([{ id: b.id, version: 3, deleted: true }]);
    expect(one("s1", a.id).text).toBe("後來改了");
  });

  it("restoring a deleted copy that was not rewritten brings it back as a copy of the card", () => {
    const { a, b } = shared();
    services.canvas.save("s2", { upserts: [], deletes: [b.id], base: { [b.id]: 1 } });
    services.canvas.save("s2", { upserts: [inputOf(b)], deletes: [], base: { [b.id]: 2 } });
    expect(one("s2", b.id).cardId).toBe(a.cardId);
    services.canvas.save("s2", { upserts: [{ ...inputOf(b), text: "復原後再改" }], deletes: [] });
    expect(one("s1", a.id).text).toBe("復原後再改");
  });

  it("restoring a deleted copy into a space the card was put into again meanwhile brings it back on its own", () => {
    const { a, b } = shared();
    services.canvas.save("s2", { upserts: [], deletes: [b.id], base: { [b.id]: 1 } });
    const again = services.canvas.place("s2", a.id).element;
    const restore = services.canvas.save("s2", { upserts: [inputOf(b)], deletes: [], base: { [b.id]: 2 } });
    expect(restore.conflicts).toEqual([]);
    // a space shows a card once: the copy put there later keeps it
    expect(one("s2", b.id).cardId).toBeUndefined();
    expect(one("s2", again.id).cardId).toBe(a.cardId);
    services.canvas.save("s2", { upserts: [{ ...inputOf(b), text: "只改這張" }], deletes: [] });
    expect([one("s1", a.id).text, one("s2", again.id).text]).toEqual([a.text, a.text]);
  });

  it("deleting a copy, or its whole space, leaves the other copies", () => {
    const { a, b } = shared();
    const c = services.canvas.place("s3", a.id).element;
    services.canvas.save("s1", { upserts: [], deletes: [a.id] });
    expect(one("s2", b.id)).toBeDefined();
    services.spaces.delete("s2");
    expect(one("s3", c.id)).toBeDefined();
    services.canvas.save("s3", { upserts: [{ ...inputOf(c), text: "還在" }], deletes: [] });
    expect(one("s3", c.id).text).toBe("還在");
  });

  it("an independent copy made by pasting is not part of the card", () => {
    const { a } = shared();
    const pasted = { ...note("共用的想法"), data: { ...(a.data as object) } };
    services.canvas.save("s1", { upserts: [pasted], deletes: [] });
    expect(one("s1", pasted.id).cardId).toBeUndefined();
  });
});

describe("unsharing a copy", () => {
  it("takes this copy out of the card, keeping its text and version, while the rest stay shared", () => {
    const { a, b } = shared();
    const c = services.canvas.place("s3", a.id).element;
    const revB = services.spaces.revision("owner", "s2")!;
    services.canvas.unshare("s2", b.id);
    expect(one("s2", b.id)).toMatchObject({ version: 1, text: a.text });
    expect(one("s2", b.id).cardId).toBeUndefined();
    expect(services.spaces.revision("owner", "s2")).toBe(revB);
    services.canvas.save("s1", { upserts: [{ ...inputOf(a), text: "只到 C" }], deletes: [] });
    expect(one("s2", b.id).text).toBe(a.text);
    expect(one("s3", c.id).text).toBe("只到 C");
  });

  it("a copy that left its card and is put into a space again starts a card of its own", () => {
    const { a, b } = shared("第一張");
    const c = services.canvas.place("s3", a.id).element;
    services.canvas.unshare("s1", a.id);
    services.canvas.save("s1", { upserts: [{ ...inputOf(one("s1", a.id)), text: "A 自己的" }], deletes: [] });
    // B shows the old card, not this one: room for it there
    const d = services.canvas.place("s2", a.id).element;
    expect(d.cardId).not.toBe(b.cardId);
    expect(one("s1", a.id).cardId).toBe(d.cardId);
    expect(one("s3", c.id).cardId).toBe(b.cardId);
    services.canvas.save("s2", { upserts: [{ ...inputOf(d), text: "新的這張改了" }], deletes: [] });
    expect([one("s1", a.id).text, one("s2", b.id).text, one("s3", c.id).text]).toEqual(["新的這張改了", "第一張", "第一張"]);
    // and search tells the two cards apart
    const hits = createSearcher(db, createRelationsReader(db)).search("第一張", "owner", { limit: 20 }).elements;
    expect(hits.map((h) => h.element.placements?.map((p) => p.id))).toEqual([[b.id, c.id]]);
    expect(createSearcher(db, createRelationsReader(db)).search("新的這張改了", "owner", { limit: 20 }).elements
      .map((h) => h.element.placements?.map((p) => p.id))).toEqual([[a.id, d.id]]);
  });

  it("frees the last copy too", () => {
    const { a, b } = shared();
    services.canvas.unshare("s1", a.id);
    expect(one("s1", a.id).cardId).toBeUndefined();
    expect(one("s2", b.id).cardId).toBeUndefined();
  });

  it("refuses an element that is not live in that space, and does nothing to one that is not shared", () => {
    const { a } = shared();
    expect(() => services.canvas.unshare("s2", a.id)).toThrowError(new DomainError("card_not_found"));
    expect(() => services.canvas.unshare("s1", "nope")).toThrowError(new DomainError("card_not_found"));
    const plain = note("單獨");
    services.canvas.save("s1", { upserts: [plain], deletes: [] });
    expect(() => services.canvas.unshare("s1", plain.id)).not.toThrow();
  });
});
