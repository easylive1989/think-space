import { describe, it, expect } from "vitest";
import { buildMindNode, mindTree, type MindNode } from "@think/shared";
import { layoutMind } from "../src/mindmap/layout";
import { afterRemoval, neighbour } from "../src/mindmap/navigate";

const node = (id: string, parent: string | null, order: string): MindNode => buildMindNode({ id, text: id, parent, order });
// right: a (a1, a2), b ; left (drawn bottom to top): c, d — so d is above c
const layout = layoutMind(mindTree([
  node("r", null, "a0"), node("a", "r", "a1"), node("b", "r", "a2"), node("c", "r", "a3"), node("d", "r", "a4"),
  node("a1", "a", "a1"), node("a2", "a", "a2"), node("d1", "d", "a1"),
])!, () => ({ w: 100, h: 20 }));

describe("neighbour", () => {
  it("goes outwards to a child, inwards to the parent, on either side", () => {
    expect(neighbour(layout, "a", "ArrowRight")).toMatch(/^a[12]$/);
    expect(neighbour(layout, "a1", "ArrowLeft")).toBe("a");
    expect(neighbour(layout, "a", "ArrowLeft")).toBe("r");
    expect(neighbour(layout, "d", "ArrowLeft")).toBe("d1");
    expect(neighbour(layout, "d1", "ArrowRight")).toBe("d");
    expect(neighbour(layout, "d", "ArrowRight")).toBe("r");
    expect(neighbour(layout, "b", "ArrowRight")).toBeNull();
  });

  it("goes outwards to a child drawn on the other side when none is drawn outwards (放射)", () => {
    const box = (id: string, side: 1 | -1, x: number, kids: string[], parent?: string) =>
      [id, { id, x, y: 0, w: 100, h: 20, depth: parent ? 2 : 1, side, open: kids.length > 0, kids, parent }] as const;
    const radial = { nodes: new Map([box("h", 1, 0, ["k"]), box("k", -1, -200, [], "h")]), order: ["h", "k"], edges: [], bounds: { x: 0, y: 0, w: 0, h: 0 } };
    expect(neighbour(radial, "h", "ArrowRight")).toBe("k");
    expect(neighbour(radial, "k", "ArrowRight")).toBe("h");
  });

  it("reaches every node of a radial map from the centre with the arrows", () => {
    const nodes: MindNode[] = [buildMindNode({ id: "r", text: "r", parent: null, order: "a0", layout: "radial" })];
    for (let m = 0; m < 4; m++) {
      nodes.push(node(`m${m}`, "r", `a${m + 1}`));
      for (let k = 0; k < 8; k++) nodes.push(node(`m${m}k${k}`, `m${m}`, `a${k + 1}`));
    }
    const radial = layoutMind(mindTree(nodes)!, () => ({ w: 100, h: 20 }));
    const seen = new Set(["r"]), todo = ["r"];
    while (todo.length) {
      const at = todo.pop()!;
      for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"] as const) {
        const next = neighbour(radial, at, key);
        if (next && !seen.has(next)) { seen.add(next); todo.push(next); }
      }
    }
    expect(seen.size).toBe(nodes.length);
  });

  it("goes from the centre to the branch nearest its line on that side", () => {
    expect(["a", "b"]).toContain(neighbour(layout, "r", "ArrowRight"));
    expect(["c", "d"]).toContain(neighbour(layout, "r", "ArrowLeft"));
  });

  it("goes up and down among siblings as drawn: the left side is drawn bottom to top", () => {
    expect(neighbour(layout, "a", "ArrowDown")).toBe("b");
    expect(neighbour(layout, "b", "ArrowUp")).toBe("a");
    expect(neighbour(layout, "a", "ArrowUp")).toBeNull();
    expect(neighbour(layout, "d", "ArrowDown")).toBe("c");
    expect(neighbour(layout, "c", "ArrowUp")).toBe("d");
    expect(neighbour(layout, "a2", "ArrowUp")).toBe("a1");
    expect(neighbour(layout, "r", "ArrowUp")).toBeNull();
  });
});

describe("afterRemoval", () => {
  it("selects the next one below, else the one above, else the parent", () => {
    expect(afterRemoval(layout, ["a1"])).toBe("a2");
    expect(afterRemoval(layout, ["a2"])).toBe("a1");
    expect(afterRemoval(layout, ["a1", "a2"])).toBe("a");
    expect(afterRemoval(layout, ["d1"])).toBe("d");
    expect(afterRemoval(layout, ["a", "a1"])).toBe("b");
  });
});
