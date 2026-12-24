import { describe, it, expect, beforeEach } from "vitest";
import { buildCard, type ElementInput } from "@think/shared";
import type Database from "better-sqlite3";
import { openDb } from "../src/db/open";
import { createServices, type Services } from "../src/services";
import { createRelationsReader, type RelationsReader } from "../src/infrastructure/sqlite/relations";
import { createSearcher, type Searcher } from "../src/search/search";
import { makeApp, login } from "./helpers";

/**
 * Spaces: s1 "公開 A", s2 "隱藏 B", s3 "公開 C", s4 "目標" (mentioned): every one the owner's alone.
 * The card starts in A.
 */
let services: Services; let db: Database.Database; let relations: RelationsReader; let searcher: Searcher;
beforeEach(() => {
  let n = 0;
  db = openDb(":memory:");
  services = createServices(db, { now: () => 1000, newId: () => `s${++n}` });
  for (const name of ["公開 A", "隱藏 B", "公開 C", "目標"]) services.spaces.create(name);
  relations = createRelationsReader(db);
  searcher = createSearcher(db, relations);
});

const note = (text: string): ElementInput => buildCard({ kind: "sticky", text, x: 0, y: 0, index: "a0" });
/** the card in the given spaces, first one first; returns the copies' ids in the same order */
function cardIn(spaces: string[], text = "共用卡片的內容"): string[] {
  const source = note(text);
  services.canvas.save(spaces[0]!, { upserts: [source], deletes: [] });
  return [source.id, ...spaces.slice(1).map((s) => services.canvas.place(s, source.id).element.id)];
}
const del = (spaceId: string, id: string) => services.canvas.save(spaceId, { upserts: [], deletes: [id] });
const place = (spaceId: string, id: string, name: string) => ({ id, spaceId, spaceName: name });

describe("opening a canvas", () => {
  it("lists, for each shared card, the other spaces it is in", () => {
    const [a, b, c] = cardIn(["s1", "s2", "s3"]);
    const plain = note("單獨的");
    services.canvas.save("s1", { upserts: [plain], deletes: [] });
    expect(services.canvas.open("owner", "s1")!.sharedCards).toEqual({
      [a!]: [place("s2", b!, "隱藏 B"), place("s3", c!, "公開 C")],
    });
    expect(services.canvas.open("owner", "s2")!.sharedCards).toEqual({
      [b!]: [place("s1", a!, "公開 A"), place("s3", c!, "公開 C")],
    });
  });

  it("opens nothing for a visitor", () => {
    cardIn(["s1", "s2", "s3"]);
    expect(services.canvas.open("visitor", "s1")).toBeUndefined();
  });

  it("leaves out deleted copies and copies in deleted spaces", () => {
    const [a, b, c] = cardIn(["s1", "s2", "s3"]);
    del("s2", b!);
    services.spaces.delete("s3");
    expect(services.canvas.open("owner", "s1")!.sharedCards[a!]).toBeUndefined();
    expect(c).toBeDefined();
  });

  it("is in the elements API for the owner, and a visitor gets the same 401 as ever", async () => {
    const ctx = makeApp();
    const cookie = await login(ctx.app);
    ctx.services.spaces.create("A"); ctx.services.spaces.create("B");
    const source = note("t");
    ctx.services.canvas.save("s1", { upserts: [source], deletes: [] });
    const copy = ctx.services.canvas.place("s2", source.id).element;
    const owner = await (await ctx.app.request("/api/spaces/s1/elements", { headers: { cookie } })).json();
    expect(owner.sharedCards).toEqual({ [source.id]: [{ id: copy.id, spaceId: "s2", spaceName: "B" }] });
    expect((await ctx.app.request("/api/spaces/s1/elements")).status).toBe(401);
  });
});

describe("mentions of a shared card", () => {
  it("say where its copies are, to the owner", () => {
    const [a, b, c] = cardIn(["s1", "s2", "s3"]);
    expect(relations.lookup([b!], "owner")[0]).toMatchObject({
      status: "ok", id: b, spaceId: "s2", placements: [place("s1", a!, "公開 A"), place("s2", b!, "隱藏 B"), place("s3", c!, "公開 C")],
    });
    expect(relations.lookup([a!], "visitor")[0]).toEqual({ status: "private", id: a });
  });

  it("leave placements out when only one copy can be seen", () => {
    const plain = note("單獨");
    services.canvas.save("s1", { upserts: [plain], deletes: [] });
    expect(relations.lookup([plain.id], "owner")[0]).not.toHaveProperty("placements");
  });

  it("answer a visitor exactly like a missing id", () => {
    const [, b] = cardIn(["s1", "s2", "s3"]);
    const [hiddenCopy] = relations.lookup([b!], "visitor");
    const [missing] = relations.lookup(["nope"], "visitor");
    expect(JSON.stringify(hiddenCopy).replace(b!, "ID")).toBe(JSON.stringify(missing).replace("nope", "ID"));
  });

  it("of a deleted copy open the card's first live copy", () => {
    const [a, b, c] = cardIn(["s1", "s2", "s3"], "被刪的那張");
    del("s1", a!);
    expect(relations.lookup([a!], "owner")[0]).toMatchObject({
      status: "ok", id: a, spaceId: "s2", spaceName: "隱藏 B", kind: "sticky", label: "被刪的那張",
      placements: [place("s2", b!, "隱藏 B"), place("s3", c!, "公開 C")],
    });
    expect(relations.lookup([a!], "visitor")[0]).toEqual({ status: "private", id: a });
  });

  it("of a deleted copy answer a visitor like a missing id", () => {
    const [a, b] = cardIn(["s1", "s2", "s3"]);
    del("s2", b!);
    expect(relations.lookup([b!], "visitor")[0]).toEqual({ status: "private", id: b });
    const [d, e] = cardIn(["s1", "s2"], "只剩隱藏的");
    del("s1", d!);
    expect(relations.lookup([d!], "visitor")[0]).toEqual({ status: "private", id: d });
    expect(relations.lookup([d!], "owner")[0]).toMatchObject({ status: "ok", spaceId: "s2", placements: [place("s2", e!, "隱藏 B")] });
    services.spaces.delete("s1");
    expect(relations.lookup([a!], "visitor")[0]).toEqual({ status: "private", id: a });
  });


  it("from several copies of one card count once", () => {
    const [a, b] = cardIn(["s1", "s2", "s3"], "見 [[s4|目標]]");
    const by = relations.mentionedBy("s4", "owner")!;
    expect(by).toHaveLength(1);
    expect(by[0]).toMatchObject({ status: "ok", id: a });
    // the copy left stands in for a deleted one
    del("s1", a!);
    expect(relations.mentionedBy("s4", "owner")).toEqual([expect.objectContaining({ status: "ok", id: b })]);
    expect(relations.mentionedBy("s4", "visitor")).toBeUndefined();
  });

  it("of any copy are mentions of the card", () => {
    const [a, b] = cardIn(["s1", "s2"]);
    const other = note(`見 [[${b}|卡]]`);
    services.canvas.save("s3", { upserts: [other], deletes: [] });
    expect(relations.relations(a!, "owner")!.mentionedBy).toEqual([expect.objectContaining({ id: other.id })]);
    expect(relations.relations(b!, "owner")!.mentionedBy).toEqual([expect.objectContaining({ id: other.id })]);
  });


  it("are offered once per card while writing [[, this space's copy first", () => {
    const [, b] = cardIn(["s1", "s2", "s3"], "候選卡片");
    const found = relations.searchTargets("候選", { spaceId: "s2", limit: 10 });
    expect(found.map((s) => s.id)).toEqual([b]);
  });

  it("are offered once, from a space without a copy", () => {
    cardIn(["s1", "s2"], "候選甲");
    expect(relations.searchTargets("候選甲", { spaceId: "s4", limit: 10 })).toHaveLength(1);
  });
});

describe("searching a shared card", () => {
  it("finds it once, with the spaces it is in", () => {
    const [a, b, c] = cardIn(["s1", "s2", "s3"], "很特別的搜尋詞");
    const owner = searcher.search("很特別的搜尋詞", "owner", { limit: 20 }).elements;
    expect(owner).toHaveLength(1);
    expect(owner[0]!.element).toMatchObject({
      placements: [place("s1", a!, "公開 A"), place("s2", b!, "隱藏 B"), place("s3", c!, "公開 C")],
    });
    // (the search API is the owner's alone; a visitor's search, were it asked for, finds nothing)
    expect(searcher.search("很特別的搜尋詞", "visitor", { limit: 20 }).elements).toEqual([]);
  });

  it("shows a visitor nothing of a card that is only in hidden spaces", () => {
    cardIn(["s2"], "只在隱藏的地方");
    expect(searcher.search("只在隱藏的地方", "visitor", { limit: 20 }).elements).toEqual([]);
  });
});
