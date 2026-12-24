import { describe, expect, it } from "vitest";
import { describeLibraryItem, findLibraryItem, libraryElements, libraryItemsOf, type LibraryItem } from "../src";

type El = Record<string, any>;
const el = (id: string, type: string, o: El = {}): El => ({
  id, type, x: 0, y: 0, width: 100, height: 50, angle: 0, groupIds: [], frameId: null, boundElements: null,
  isDeleted: false, version: 7, versionNonce: 1, seed: 1, index: "a0", ...o,
});

/** a database icon: a box with "DB" bound inside it, and a cylinder top, grouped */
const database: LibraryItem = {
  id: "lib-db", name: "資料庫", status: "unpublished", created: 1,
  elements: [
    el("box", "rectangle", { x: 10, y: 20, width: 100, height: 80, groupIds: ["g1"], boundElements: [{ id: "label", type: "text" }] }),
    el("label", "text", { x: 40, y: 50, width: 30, height: 20, groupIds: ["g1"], containerId: "box", text: "DB", originalText: "DB" }),
    el("top", "ellipse", { x: 10, y: 0, width: 100, height: 30, groupIds: ["g1"] }),
    el("gone", "rectangle", { isDeleted: true }),
  ],
};
/** a stick figure: lines and a small circle, nothing an arrow binds to except the head */
const figure: LibraryItem = {
  id: "lib-fig", status: "published", created: 2,
  elements: [
    el("body", "line", { x: 50, y: 40, width: 0, height: 60, points: [[0, 0], [0, 60]] }),
    el("arms", "line", { x: 50, y: 60, width: 60, height: 0, points: [[-30, 0], [30, 0]] }),
  ],
};
const shot: LibraryItem = { id: "lib-img", name: "截圖", status: "unpublished", created: 3, elements: [el("pic", "image", { fileId: "f" })] };
const card: LibraryItem = { id: "lib-card", name: "卡片", status: "unpublished", created: 4, elements: [el("c", "embeddable", { link: "thinkspace://card/c" })] };

describe("libraryItemsOf", () => {
  it("keeps the items it can read and skips the rest", () => {
    expect(libraryItemsOf([database, { id: 3 }, null, { id: "x", elements: "no" }]).map((i) => i.id)).toEqual(["lib-db"]);
  });
});

describe("describeLibraryItem", () => {
  it("says what an item is: its size, shapes and words, leaving out deleted elements", () => {
    expect(describeLibraryItem(database)).toEqual({
      id: "lib-db", name: "資料庫", width: 100, height: 100, elements: 3,
      shapes: { rectangle: 1, text: 1, ellipse: 1 }, texts: ["DB"], placeable: true,
    });
  });

  it("measures lines by their points and has no name when the item has none", () => {
    expect(describeLibraryItem(figure)).toMatchObject({ name: null, width: 60, height: 60, placeable: true });
  });

  it("says why an item with an image or a card cannot be placed", () => {
    expect(describeLibraryItem(shot)).toMatchObject({ placeable: false, reason: expect.stringContaining("圖片") });
    expect(describeLibraryItem(card)).toMatchObject({ placeable: false, reason: expect.stringContaining("卡片") });
  });
});

describe("findLibraryItem", () => {
  const items = [database, figure, { ...shot, name: "重複" }, { ...card, name: "重複" }];
  it("finds by id first, then by its whole name", () => {
    expect(findLibraryItem(items, "lib-fig")).toEqual({ item: figure });
    expect(findLibraryItem(items, "資料庫")).toEqual({ item: database });
  });
  it("says when nothing or more than one has that name", () => {
    expect(findLibraryItem(items, "沒有")).toMatchObject({ error: expect.stringContaining("找不到素材") });
    expect(findLibraryItem(items, "重複")).toMatchObject({ error: expect.stringContaining("lib-img") });
  });
});

describe("libraryElements", () => {
  it("copies the elements with new ids, moved so the item's top-left is at (x, y)", () => {
    const { elements } = libraryElements(database, { x: 400, y: 100 });
    expect(elements).toHaveLength(3);
    const box = elements.find((e) => (e.data as El).type === "rectangle")!;
    const label = elements.find((e) => (e.data as El).type === "text")!;
    const top = elements.find((e) => (e.data as El).type === "ellipse")!;
    expect([box.id, label.id, top.id].some((id) => ["box", "label", "top"].includes(id))).toBe(false);
    expect(box.data).toMatchObject({ id: box.id, x: 400, y: 120, version: 1, isDeleted: false, frameId: null });
    expect(top.data).toMatchObject({ x: 400, y: 100 });
    // the label stays in its box, both ways
    expect(label.data).toMatchObject({ containerId: box.id, x: 430, y: 150 });
    expect((box.data as El).boundElements).toEqual([{ id: label.id, type: "text" }]);
    // stored like the canvas stores them
    expect(label).toMatchObject({ kind: "shape", text: "DB" });
    expect(box).toMatchObject({ kind: "shape", text: "" });
  });

  it("gives each placement its own groups, plus one around the whole item", () => {
    const a = libraryElements(database, { x: 0, y: 0 }).elements;
    const b = libraryElements(database, { x: 0, y: 0 }).elements;
    const groupsOf = (els: typeof a) => (els[0]!.data as El).groupIds as string[];
    expect(groupsOf(a)).toHaveLength(2);
    expect(groupsOf(a)).not.toContain("g1");
    for (const e of a) expect((e.data as El).groupIds).toEqual(groupsOf(a));
    expect(groupsOf(a).some((g) => groupsOf(b).includes(g))).toBe(false);
  });

  it("does not group a single element", () => {
    const one: LibraryItem = { ...database, elements: [el("only", "rectangle", { groupIds: [] })] };
    expect((libraryElements(one, { x: 0, y: 0 }).elements[0]!.data as El).groupIds).toEqual([]);
  });

  it("keeps arrows bound to what is in the item and lets go of anything outside it", () => {
    const linked: LibraryItem = {
      id: "l", status: "unpublished", created: 0,
      elements: [
        el("a", "rectangle", { boundElements: [{ id: "arr", type: "arrow" }, { id: "outside", type: "arrow" }] }),
        el("arr", "arrow", { x: 0, y: 0, points: [[0, 0], [10, 10]], startBinding: { elementId: "a", focus: 0, gap: 5 }, endBinding: { elementId: "far", focus: 0, gap: 5 } }),
        el("t", "text", { containerId: "elsewhere", frameId: "someFrame", text: "x" }),
      ],
    };
    const { elements } = libraryElements(linked, { x: 0, y: 0 });
    const [a, arr, t] = elements.map((e) => e.data as El);
    expect(a!.boundElements).toEqual([{ id: arr!.id, type: "arrow" }]);
    expect(arr!.startBinding).toEqual({ elementId: a!.id, focus: 0, gap: 5 });
    expect(arr!.endBinding).toBeNull();
    expect(t).toMatchObject({ containerId: null, frameId: null });
  });

  it("keeps a frame of its own and its contents, and puts the rest in the frame asked for", () => {
    const framed: LibraryItem = {
      id: "f", status: "unpublished", created: 0,
      elements: [el("fr", "frame", { name: "區" }), el("in", "rectangle", { frameId: "fr" })],
    };
    expect(() => libraryElements(framed, { x: 0, y: 0, frame: "F" })).toThrow("框");
    const { elements } = libraryElements(framed, { x: 0, y: 0 });
    expect(elements[0]).toMatchObject({ kind: "frame", text: "區" });
    // as on the canvas, a frame and what is in it are never one group
    for (const e of elements) expect((e.data as El).groupIds).toEqual([]);
    expect((elements[1]!.data as El).frameId).toBe(elements[0]!.id);
    const inF = libraryElements(database, { x: 0, y: 0, frame: "F" }).elements;
    for (const e of inF) expect((e.data as El).frameId).toBe("F");
  });

  it("names the largest element an arrow can bind to, or none", () => {
    const { elements, anchor } = libraryElements(database, { x: 0, y: 0 });
    expect(anchor).toBe(elements.find((e) => (e.data as El).type === "rectangle")!.id);
    expect(libraryElements(figure, { x: 0, y: 0 }).anchor).toBeNull();
  });

  it("refuses an item it cannot place", () => {
    expect(() => libraryElements(shot, { x: 0, y: 0 })).toThrow("圖片");
    expect(() => libraryElements(card, { x: 0, y: 0 })).toThrow("卡片");
    expect(() => libraryElements({ ...database, elements: [] }, { x: 0, y: 0 })).toThrow("空的");
  });
});
