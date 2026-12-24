import { describe, it, expect, beforeEach } from "vitest";
import { buildArticleCard, buildBoardCard, buildCard, buildEmbed, type CardWallPage, type ElementInput } from "@think/shared";
import { makeApp } from "./helpers";
import { createCardWall, type CardWall } from "../src/infrastructure/sqlite/card-wall";
import { createRelationsReader } from "../src/infrastructure/sqlite/relations";

let made: ReturnType<typeof makeApp>;
let wall: CardWall;
const at = (t: number) => { made.clock.t = t; };
const sticky = (id: string, text: string, extra: Record<string, unknown> = {}): ElementInput => {
  const c = buildCard({ kind: "sticky", text, x: 0, y: 0, index: null });
  return { ...c, id, data: { ...(c.data as object), id, ...extra } };
};
const save = (space: string, upserts: ElementInput[], deletes: string[] = []) => made.services.canvas.save(space, { upserts, deletes });
const ids = (p: CardWallPage) => p.cards.map((c) => c.id);

beforeEach(() => {
  made = makeApp();
  wall = createCardWall(made.db, createRelationsReader(made.db));
  made.services.spaces.create("書 A");
  made.services.spaces.create("書 B");
});

describe("card wall", () => {
  it("lists the cards of every space, the latest edited first, and nothing else (not embeds: 2026-12-10)", () => {
    at(10); save("s1", [sticky("a", "甲")]);
    at(20); save("s2", [sticky("b", "乙")]);
    const embed = buildEmbed({ url: "https://example.org/x", title: "網頁", x: 0, y: 0, index: null });
    at(30); save("s1", [
      { ...embed, id: "e", data: { ...(embed.data as object), id: "e" } },
      { id: "f", kind: "frame", text: "框", data: { type: "frame" } },
      { id: "i", kind: "image", text: "圖", data: { type: "image" } },
      { id: "r", kind: "shape", text: "", data: { type: "rectangle" } },
      sticky("blank", "   "),
      sticky("lines", "\n\t \r\n"),
    ]);
    const page = wall.list({ kind: "all", limit: 60 });
    expect(ids(page)).toEqual(["b", "a"]);
    expect(page.next).toBeNull();
    expect(page.cards[0]).toMatchObject({
      kind: "sticky", text: "乙", editedAt: 20, placements: [{ id: "b", spaceId: "s2", spaceName: "書 B" }],
      look: { backgroundColor: "#fff3a3", customData: { kind: "sticky" } },
    });
    // only what drawing the card takes
    expect(Object.keys((page.cards[0] as { look: object }).look).sort()).toEqual(["backgroundColor", "customData"]);
  });

  it("leaves out deleted cards and the cards of deleted spaces", () => {
    at(10); save("s1", [sticky("a", "甲"), sticky("gone", "刪掉的")]);
    save("s1", [], ["gone"]);
    save("s2", [sticky("b", "乙")]);
    made.services.spaces.delete("s2");
    expect(ids(wall.list({ kind: "all", limit: 60 }))).toEqual(["a"]);
  });

  it("shows a shared card once, with every space it is in, the latest edited copy first", () => {
    at(10); save("s1", [sticky("a", "共用的想法")]);
    at(20); const copy = made.services.canvas.place("s2", "a").element;
    const page = wall.list({ kind: "all", limit: 60 });
    expect(page.cards).toHaveLength(1);
    expect(page.cards[0]).toMatchObject({ kind: "sticky", text: "共用的想法", editedAt: 20 });
    expect((page.cards[0] as { placements: object[] }).placements).toEqual([
      { id: copy.id, spaceId: "s2", spaceName: "書 B" }, { id: "a", spaceId: "s1", spaceName: "書 A" },
    ]);
    expect(ids(wall.list({ kind: "all", space: "s1", limit: 60 }))).toEqual([page.cards[0]!.id]);
  });

  it("lists highlights in no space, and a highlight's card where it is", () => {
    at(10); const { highlight: placed } = made.services.highlights.create({ quote: "放進去的", source: "紙本書" });
    at(20); const { highlight: loose } = made.services.highlights.create({ quote: "還沒放的", source: "紙本書" });
    at(30); made.services.highlights.place("s1", placed.id);
    at(40); const { highlight: other } = made.services.highlights.create({ quote: "放了又拿掉", source: "紙本書" });
    const card = made.services.highlights.place("s2", other.id).element;
    save("s2", [], [card.id]);
    const all = wall.list({ kind: "all", limit: 60 });
    expect(all.cards.map((c) => [c.kind, c.id])).toEqual([["highlight", other.id], ["quote", placed.id], ["highlight", loose.id]]);
    expect(all.cards[2]).toMatchObject({ kind: "highlight", editedAt: 20, summary: { kind: "highlight", quote: "還沒放的", placements: [] } });
    expect(all.cards[1]).toMatchObject({ kind: "quote", placements: [{ spaceId: "s1" }] });
    expect(ids(wall.list({ kind: "quote", limit: 60 }))).toEqual([placed.id]);
    // a space has no highlights in none
    expect(ids(wall.list({ kind: "all", space: "s1", limit: 60 }))).toEqual([placed.id]);
    // nor does a deleted one
    made.services.highlights.remove(loose.id);
    expect(ids(wall.list({ kind: "all", limit: 60 }))).toEqual([other.id, placed.id]);
  });

  it("leaves board cards (白板卡) out, under every kind and space", () => {
    const b = buildBoardCard({ spaceId: "s2", x: 0, y: 0, index: null });
    at(10); save("s1", [{ ...b, id: "bd", data: { ...(b.data as object), id: "bd" } }, sticky("a", "甲")]);
    expect(ids(wall.list({ kind: "all", limit: 60 }))).toEqual(["a"]);
    expect(ids(wall.list({ kind: "all", space: "s1", limit: 60 }))).toEqual(["a"]);
    for (const kind of ["sticky", "quote"] as const) {
      expect(ids(wall.list({ kind, limit: 60 }))).not.toContain("bd");
    }
  });

  it("leaves article cards (文章卡) out, under every kind and space", () => {
    const note = made.services.reading.createArticle({ title: "筆記", body: "內文" });
    const r = buildArticleCard({ articleId: note.id, x: 0, y: 0, index: null });
    // saved (the card is on the board), yet not on the wall
    at(10); expect(save("s1", [{ ...r, id: "rd", data: { ...(r.data as object), id: "rd" } }, sticky("a", "甲")]).conflicts).toEqual([]);
    expect(ids(wall.list({ kind: "all", limit: 60 }))).toEqual(["a"]);
    expect(ids(wall.list({ kind: "all", space: "s1", limit: 60 }))).toEqual(["a"]);
    for (const kind of ["sticky", "quote"] as const) {
      expect(ids(wall.list({ kind, limit: 60 }))).not.toContain("rd");
    }
  });

  it("narrows to one kind and one space", () => {
    at(10); save("s1", [sticky("a", "甲")]);
    const embed = buildEmbed({ url: "https://youtu.be/dQw4w9WgXcQ", title: "影片", x: 0, y: 0, index: null });
    at(20); save("s2", [{ ...embed, id: "v", data: { ...(embed.data as object), id: "v" } }, sticky("b", "乙")]);
    expect(ids(wall.list({ kind: "sticky", limit: 60 }))).toEqual(["b", "a"]);
    expect(ids(wall.list({ kind: "all", space: "s2", limit: 60 }))).toEqual(["b"]);
    expect(ids(wall.list({ kind: "sticky", space: "s2", limit: 60 }))).toEqual(["b"]);
    expect(ids(wall.list({ kind: "all", space: "nope", limit: 60 }))).toEqual([]);
  });

  it("pages through everything once, cards and highlights alike, even when many share a time", () => {
    at(5);
    save("s1", Array.from({ length: 25 }, (_, i) => sticky(`c${String(i).padStart(2, "0")}`, `卡 ${i}`)));
    for (let i = 0; i < 6; i++) made.services.highlights.create({ quote: `畫線 ${i}`, source: "紙本書" });
    const seen: string[] = [];
    let before: string | undefined;
    for (;;) {
      const page = wall.list({ kind: "all", limit: 7, before });
      seen.push(...ids(page));
      if (!page.next) break;
      before = page.next;
    }
    expect(seen).toHaveLength(31);
    expect(new Set(seen).size).toBe(31);
    expect(seen).toEqual(ids(wall.list({ kind: "all", limit: 100 })));
  });

  it("refuses a cursor it did not make", () => {
    expect(() => wall.list({ kind: "all", limit: 10, before: "x" })).toThrow("invalid_cursor");
  });

  it("answers a page of 10k elements within 100ms", () => {
    const els: ElementInput[] = Array.from({ length: 10_000 }, (_, i) => sticky(`n${i}`, `便利貼 ${i}`));
    save("s1", els);
    wall.list({ kind: "all", limit: 60 });
    const t = performance.now();
    const page = wall.list({ kind: "all", limit: 60 });
    expect(performance.now() - t).toBeLessThan(100);
    expect(page.cards).toHaveLength(60);
  });
});

describe("card wall search", () => {
  it("finds a sticky by its words, a highlight by its quote or its source, never an embed", () => {
    at(10); save("s1", [sticky("a", "關於 {{red|專注}} 的筆記 [[s2|書 B]]"), sticky("b", "別的東西")]);
    const embed = buildEmbed({ url: "https://example.org/deep-work", title: "深度工作", x: 0, y: 0, index: null });
    at(20); save("s2", [{ ...embed, id: "e", data: { ...(embed.data as object), id: "e" } }]);
    at(30); const { highlight: loose } = made.services.highlights.create({ quote: "專注是一種能力", source: "Deep Work 紙本" });
    at(40); const { highlight: placed } = made.services.highlights.create({ quote: "刻意練習", source: "Peak 紙本" });
    made.services.highlights.place("s1", placed.id);

    expect(ids(wall.list({ kind: "all", q: "專注", limit: 60 }))).toEqual([loose.id, "a"]);
    expect(ids(wall.list({ kind: "all", q: "深度", limit: 60 }))).toEqual([]);
    expect(ids(wall.list({ kind: "all", q: "DEEP-WORK", limit: 60 }))).toEqual([]);
    expect(ids(wall.list({ kind: "all", q: "deep work 紙本", limit: 60 }))).toEqual([loose.id]);
    expect(ids(wall.list({ kind: "all", q: "peak", limit: 60 }))).toEqual([placed.id]);
    // what shows, not the marks: a mention's name is found, its id and a colour's name are not
    expect(ids(wall.list({ kind: "all", q: "書 B", limit: 60 }))).toEqual(["a"]);
    expect(ids(wall.list({ kind: "all", q: "s2", limit: 60 }))).toEqual([]);
    expect(ids(wall.list({ kind: "all", q: "red", limit: 60 }))).toEqual([]);
    // a blank search is no search
    expect(ids(wall.list({ kind: "all", q: "  ", limit: 60 }))).toHaveLength(4);
  });

  it("finds a highlight by its book's or article's title", () => {
    const article = made.services.reading.createArticle({ title: "注意力經濟", body: "內文" });
    at(10); const { highlight } = made.services.highlights.create({ quote: "引文一段", doc: { kind: "article", id: article.id }, where: "第二節" });
    expect(ids(wall.list({ kind: "all", q: "注意力", limit: 60 }))).toEqual([highlight.id]);
    expect(ids(wall.list({ kind: "all", q: "第二節", limit: 60 }))).toEqual([highlight.id]);
    made.services.highlights.place("s1", highlight.id);
    expect(ids(wall.list({ kind: "quote", q: "注意力", limit: 60 }))).toEqual([highlight.id]);
  });

  it("works with a kind and a space, and pages through what it finds", () => {
    at(5);
    save("s1", Array.from({ length: 30 }, (_, i) => sticky(`m${String(i).padStart(2, "0")}`, i % 3 === 0 ? `找我 ${i}` : `其他 ${i}`)));
    save("s2", [sticky("x", "找我 也在 B")]);
    const embed = buildEmbed({ url: "https://example.org/找我", title: "找我", x: 0, y: 0, index: null });
    save("s1", [{ ...embed, id: "e", data: { ...(embed.data as object), id: "e" } }]);
    expect(ids(wall.list({ kind: "all", q: "找我", limit: 60 }))).not.toContain("e");
    expect(ids(wall.list({ kind: "sticky", space: "s2", q: "找我", limit: 60 }))).toEqual(["x"]);
    const seen: string[] = [];
    let before: string | undefined;
    for (;;) {
      const page = wall.list({ kind: "sticky", space: "s1", q: "找我", limit: 4, before });
      seen.push(...ids(page));
      if (!page.next) break;
      before = page.next;
    }
    expect(seen).toHaveLength(10);
    expect(new Set(seen).size).toBe(10);
  });
});
