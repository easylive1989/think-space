import { describe, it, expect } from "vitest";
import { buildPageCard, canShare, fitsKind, PAGE_CARD_SIZE, pageCardContent, pageCardOf } from "../src/elements";
import { WRITABLE_ELEMENT_KINDS } from "../src/model";
import { elementLabel } from "../src/links";
import { describeElement } from "../src/space-reading";

const data = (el: { data: unknown }) => el.data as Record<string, any>;

describe("互動頁卡 (page cards)", () => {
  it("are a card the canvas draws itself, pointing at a page by its id, with its name and maybe a cover", () => {
    const card = buildPageCard({ pageId: "pg1", title: "火箭引擎", cover: "file000000000000000001", x: 10, y: 20, index: "a0" });
    expect(card.kind).toBe("page");
    expect(card.text).toBe("火箭引擎");
    expect(data(card)).toMatchObject({
      id: card.id, type: "embeddable", x: 10, y: 20, width: PAGE_CARD_SIZE.width, height: PAGE_CARD_SIZE.height,
      link: `thinkspace://card/${card.id}`, customData: { kind: "page", page: "pg1", title: "火箭引擎", cover: "file000000000000000001" },
      index: "a0", frameId: null,
    });
    expect(fitsKind("page", card.data)).toBe(true);
    expect(pageCardOf(card.data)).toEqual({ page: "pg1", title: "火箭引擎", cover: "file000000000000000001" });
    const sized = buildPageCard({ pageId: "pg1", title: "x", x: 0, y: 0, width: 300, height: 200, index: null });
    expect([data(sized).width, data(sized).height, data(sized).customData.cover]).toEqual([300, 200, undefined]);
  });

  it("are written by the canvas, the CLI and the API, and never shared", () => {
    expect(WRITABLE_ELEMENT_KINDS).toContain("page");
    expect(canShare("page")).toBe(false);
  });

  it("hold their name as text with its marks escaped (no mention, no colour), at most 200 characters", () => {
    expect(pageCardContent({ page: "pg1", title: " [[x|y]] {{red|z}} " })).toEqual({
      text: "[​[x|y]] {​{red|z}}", customData: { kind: "page", page: "pg1", title: "[[x|y]] {{red|z}}" },
    });
    expect(pageCardContent({ page: "pg1", title: "   " }).customData.title).toBe("互動頁");
    expect([...pageCardContent({ page: "pg1", title: "長".repeat(300) }).customData.title]).toHaveLength(200);
  });

  it("read no page from anything else, and refuse a cover that is not a file id", () => {
    for (const d of [null, {}, { customData: {} }, { customData: { page: 3 } }, { customData: { page: "bad id!" } }, { customData: { page: "" } }])
      expect(pageCardOf(d)).toBeUndefined();
    expect(pageCardOf({ customData: { page: "pg1", title: "t", cover: "../x" } })).toBeUndefined();
    expect(pageCardOf({ customData: { page: "pg1", title: "t", cover: null } })).toEqual({ page: "pg1", title: "t" });
  });

  it("are named by their name where they are listed, and read as a page", () => {
    expect(elementLabel({ kind: "page", text: "火箭引擎" })).toBe("火箭引擎");
    const card = buildPageCard({ pageId: "pg1", title: "火箭引擎", x: 0, y: 0, index: "a0" });
    expect(describeElement({ ...card, spaceId: "s1", version: 1, updatedAt: 0 } as never, false)).toMatchObject({
      kind: "page", id: card.id, page: "pg1", title: "火箭引擎", x: 0, y: 0, width: PAGE_CARD_SIZE.width,
    });
  });
});
