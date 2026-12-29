import { describe, it, expect, beforeEach } from "vitest";
import { buildCard, cardFullText, cardTitle, cleanCardTitle, describeElement, elementLabel, exportElements, SpaceDraft, type ElementInput } from "@think/shared";
import { openDb } from "../src/db/open";
import { createServices, type Services } from "../src/services";
import { createRelationsReader, type RelationsReader } from "../src/infrastructure/sqlite/relations";
import { createSearcher, type Searcher } from "../src/search/search";

/** 便利貼的標題 (2026-12-10): customData.title, apart from the text */
const titled = (id: string, title: string, text: string): ElementInput =>
  ({ id, kind: "sticky", text, data: { type: "embeddable", customData: { kind: "sticky", title } } });

describe("a sticky note's title", () => {
  it("is one line, trimmed and cut short; only a sticky note has one", () => {
    expect(cleanCardTitle("  複利\n效應  ")).toBe("複利 效應");
    expect(cleanCardTitle("x".repeat(300))).toHaveLength(100);
    expect(cleanCardTitle(42)).toBe("");
    expect(cardTitle(titled("a", " 複利效應 ", ""))).toBe("複利效應");
    expect(cardTitle({ kind: "embed", data: { customData: { title: "影片" } } })).toBeUndefined();
    expect(cardTitle({ kind: "sticky", data: { customData: {} } })).toBeUndefined();
  });

  it("names the note where it is mentioned; without one its first line does", () => {
    expect(elementLabel(titled("a", "複利效應", "小改變每天累積\n第二行"))).toBe("複利效應");
    expect(elementLabel({ kind: "sticky", text: "小改變每天累積\n第二行" })).toBe("小改變每天累積");
    // a note's text is markdown: named by its words, or as written when it shows none
    expect(elementLabel({ kind: "sticky", text: "---\n## **重點** [文](https://x.y)\n第二行" })).toBe("重點 文");
    expect(elementLabel({ kind: "sticky", text: "---" })).toBe("---");
    expect(elementLabel({ kind: "embed", text: "影片\nhttps://x", data: { customData: { title: "別的" } } })).toBe("影片");
  });

  it("reads before the text, as plain text that is never a mention", () => {
    expect(cardFullText(titled("a", "複利", "內文"))).toBe("複利\n內文");
    expect(cardFullText(titled("a", "複利", "  "))).toBe("複利");
    expect(cardFullText(titled("a", "[[x|y]]", "內文"))).toBe("[​[x|y]]\n內文");
    expect(cardFullText({ kind: "sticky", text: "內文" })).toBe("內文");
  });

  it("is built, changed and taken off by a draft, and read back", () => {
    const card = buildCard({ kind: "sticky", text: "內文", title: " 複利 ", x: 0, y: 0, index: "a0" });
    expect((card.data as any).customData).toEqual({ kind: "sticky", title: "複利" });
    expect((buildCard({ kind: "sticky", text: "內文", title: "", x: 0, y: 0, index: "a0" }).data as any).customData).toEqual({ kind: "sticky" });
    const draft = new SpaceDraft({ id: "s1", name: "白板" } as any, [{ ...card, version: 1, spaceId: "s1" } as any], 1);
    draft.update(card.id, { title: "習慣" });
    expect((draft.get(card.id).data as any).customData.title).toBe("習慣");
    const record = { ...draft.get(card.id), version: 2, spaceId: "s1" } as any;
    expect(describeElement(record, true)).toMatchObject({ kind: "sticky", title: "習慣", text: "內文" });
    draft.update(card.id, { title: "" });
    expect((draft.get(card.id).data as any).customData).not.toHaveProperty("title");
    expect(describeElement({ ...draft.get(card.id), version: 3, spaceId: "s1" } as any, true)).not.toHaveProperty("title");
  });

  it("is exported on a line of its own above the text", () => {
    const card = buildCard({ kind: "sticky", text: "內文", title: "複利", x: 0, y: 0, index: "a0" });
    const file = exportElements([{ ...card, version: 1, spaceId: "s1" } as any], { boardName: () => undefined, image: () => undefined });
    expect((file.elements as any[]).find((e: any) => e.type === "text").originalText).toBe("複利\n\n內文");
  });
});

describe("finding a sticky note by its title", () => {
  let services: Services; let r: RelationsReader; let s: Searcher;
  beforeEach(() => {
    const db = openDb(":memory:");
    const ids = ["s1"];
    services = createServices(db, { now: () => 1000, newId: () => ids.shift()! });
    services.spaces.create("習慣");
    services.canvas.save("s1", {
      upserts: [titled("t1", "複利效應", "小改變每天累積"), titled("t2", "只有標題", ""), { id: "n1", kind: "sticky", text: "沒有標題的卡", data: { type: "embeddable" } }],
      deletes: [],
    });
    r = createRelationsReader(db);
    s = createSearcher(db, r);
  });

  it("is offered by its title, with the start of its text under it", () => {
    const [found] = r.searchTargets("複利", { limit: 10 });
    expect(found).toMatchObject({ id: "t1", label: "複利效應", excerpt: "小改變每天累積" });
    expect(r.searchTargets("小改變", { limit: 10 }).map((t) => t.id)).toEqual(["t1"]);
    expect(r.searchTargets("只有標題", { limit: 10 })).toMatchObject([{ id: "t2", label: "只有標題" }]);
    expect(r.searchTargets("只有標題", { limit: 10 })[0]).not.toHaveProperty("excerpt");
    expect(r.searchTargets("沒有標題", { limit: 10 })[0]).not.toHaveProperty("excerpt");
  });

  it("is looked up by its title", () => {
    expect(r.lookup(["t1", "n1"], "owner").map((x: any) => x.label)).toEqual(["複利效應", "沒有標題的卡"]);
  });

  it("is found in search, its title before its text", () => {
    const result = s.search("複利", "owner", { limit: 10 });
    expect(result.elements.map((e) => e.element.id)).toEqual(["t1"]);
    expect(result.elements[0]!.snippet.text).toContain("複利效應");
  });
});
