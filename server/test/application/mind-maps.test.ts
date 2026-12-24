import { describe, it, expect, beforeEach } from "vitest";
import { buildCard, buildMindNode, type ElementInput } from "@think/shared";
import { openDb } from "../../src/db/open";
import { createServices, type Services } from "../../src/services";
import { DomainError } from "../../src/domain/errors";

let t: number; let n: number; let services: Services;
beforeEach(() => {
  t = 1000; n = 0;
  services = createServices(openDb(":memory:"), { now: () => t, newId: () => `s${++n}` });
});
const sticky = (): ElementInput => buildCard({ kind: "sticky", text: "便利貼", x: 0, y: 0, index: "a0" });
const codeOf = (f: () => unknown) => {
  try {
    f();
  } catch (err) {
    if (err instanceof DomainError) return err.code;
    throw err;
  }
  return undefined;
};

describe("mind maps (心智圖)", () => {
  it("makes a mind map with its centre, named as the map", () => {
    const space = services.spaces.create("讀書計畫", "mindmap");
    expect(space).toMatchObject({ name: "讀書計畫", kind: "mindmap" });
    const opened = services.canvas.open("owner", space.id)!;
    expect(opened.space.kind).toBe("mindmap");
    expect(opened.elements).toHaveLength(1);
    expect(opened.elements[0]).toMatchObject({ kind: "node", text: "讀書計畫", version: 1, data: { type: "mind", parent: null } });
  });

  it("leaves a free board as every board was before", () => {
    const space = services.spaces.create("白板");
    expect(space).not.toHaveProperty("kind");
    expect(services.canvas.open("owner", space.id)!.elements).toEqual([]);
  });

  it("keeps the kind of board when it is changed", () => {
    const space = services.spaces.create("圖", "mindmap");
    expect(services.spaces.update(space.id, { name: "新名字" })).toMatchObject({ kind: "mindmap", name: "新名字" });
    expect(services.spaces.find("owner", space.id)).toMatchObject({ kind: "mindmap" });
  });

  it("saves nodes under the centre", () => {
    const space = services.spaces.create("圖", "mindmap");
    const root = services.canvas.open("owner", space.id)!.elements[0]!;
    const child = buildMindNode({ text: "子節點", parent: root.id, order: "a1" });
    expect(services.canvas.save(space.id, { upserts: [child], deletes: [], base: { [child.id]: 0 } }).conflicts).toEqual([]);
    expect(services.canvas.open("owner", space.id)!.elements.map((e) => e.text)).toEqual(["圖", "子節點"]);
  });

  it("refuses what a board does not hold, writing nothing", () => {
    const map = services.spaces.create("圖", "mindmap");
    const board = services.spaces.create("白板");
    const root = services.canvas.open("owner", map.id)!.elements[0]!;
    expect(codeOf(() => services.canvas.save(map.id, { upserts: [sticky()], deletes: [] }))).toBe("wrong_board_kind");
    expect(codeOf(() => services.canvas.save(board.id, { upserts: [buildMindNode({ text: "x", parent: null, order: "a0" })], deletes: [] })))
      .toBe("wrong_board_kind");
    expect(codeOf(() => services.canvas.save(map.id, { upserts: [], deletes: [root.id] }))).toBe("invalid_mind_map");
    expect(codeOf(() => services.canvas.save(map.id, { upserts: [buildMindNode({ text: "第二個中心", parent: null, order: "a2" })], deletes: [] })))
      .toBe("invalid_mind_map");
    expect(services.canvas.open("owner", map.id)!.elements).toHaveLength(1);
    expect(services.canvas.open("owner", board.id)!.elements).toEqual([]);
  });

  it("puts no card of another board into a mind map", () => {
    const board = services.spaces.create("白板");
    const map = services.spaces.create("圖", "mindmap");
    const card = sticky();
    services.canvas.save(board.id, { upserts: [card], deletes: [] });
    expect(codeOf(() => services.canvas.place(map.id, card.id))).toBe("wrong_board_kind");
  });
});
