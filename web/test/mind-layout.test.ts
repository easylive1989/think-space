import { describe, it, expect } from "vitest";
import { buildMindNode, mindTree, type MindNode } from "@think/shared";
import { AUTO_COLORS, BADGE, GAP, MAIN_SPACING, ROOT_GAP, SPACING, badgeAt, layoutMind } from "../src/mindmap/layout";

const node = (id: string, parent: string | null, order: string, extra: Partial<MindNode["data"]> = {}): MindNode => {
  const n = buildMindNode({ id, text: id, parent, order });
  return { ...n, data: { ...n.data, ...extra } };
};
const sized = (w = 100, h = 20) => () => ({ w, h });

describe("layoutMind", () => {
  it("puts the centre in the middle and shares main branches out clockwise: right top to bottom, then left bottom to top", () => {
    const tree = mindTree([node("r", null, "a0"), node("a", "r", "a1"), node("b", "r", "a2"), node("c", "r", "a3"), node("d", "r", "a4")])!;
    const l = layoutMind(tree, sized());
    const at = (id: string) => l.nodes.get(id)!;
    expect(at("r")).toMatchObject({ x: -50, y: -10, depth: 0, side: 0 });
    expect([at("a").side, at("b").side, at("c").side, at("d").side]).toEqual([1, 1, -1, -1]);
    expect(at("a").y).toBeLessThan(at("b").y);
    // the left side runs bottom to top: the last one is at the top
    expect(at("d").y).toBeLessThan(at("c").y);
    expect(at("a").x).toBe(50 + ROOT_GAP);
    expect(at("c").x + at("c").w).toBe(-50 - ROOT_GAP);
    // stacked with the main branches' spacing, centred on the centre
    expect(at("b").y - at("a").y).toBe(20 + MAIN_SPACING);
    expect(at("a").y + at("b").y + 20).toBe(0);
    // the DOM's order follows the data: the centre, then each branch in order
    expect(l.order).toEqual(["r", "a", "b", "c", "d"]);
    expect(at("r").kids).toEqual(["a", "b", "c", "d"]);
  });

  it("shares main branches out by how tall they are, keeping them clockwise", () => {
    // a holds six nodes, b and c none: a alone on the right, b and c on the left (by count it would be a, b | c)
    const tree = mindTree([
      node("r", null, "a0"), node("a", "r", "a1"), node("b", "r", "a2"), node("c", "r", "a3"),
      ...["1", "2", "3", "4", "5", "6"].map((k) => node(`a${k}`, "a", `a${k}`)),
    ])!;
    const l = layoutMind(tree, sized());
    expect(["a", "b", "c"].map((id) => l.nodes.get(id)!.side)).toEqual([1, -1, -1]);
    expect(l.nodes.get("r")!.kids).toEqual(["a", "b", "c"]);
  });

  it("keeps the first half on the right when the sides would be as tall either way", () => {
    const tree = mindTree([node("r", null, "a0"), node("a", "r", "a1"), node("b", "r", "a2"), node("c", "r", "a3")])!;
    const l = layoutMind(tree, sized());
    expect(["a", "b", "c"].map((id) => l.nodes.get(id)!.side)).toEqual([1, 1, -1]);
  });

  it("spreads main branches all around the centre when the centre says radial, nothing on top of anything", () => {
    const ids = ["a", "b", "c", "d", "e", "f"];
    const tree = mindTree([
      node("r", null, "a0", { layout: "radial" }),
      ...ids.map((id, i) => node(id, "r", `a${i}`)),
      // a big branch: opened up around its node instead of one tall column
      ...Array.from({ length: 40 }, (_, i) => node(`a${i}x`, "a", `a${i.toString().padStart(2, "0")}`)),
      ...ids.slice(1).flatMap((id) => [1, 2, 3].map((k) => node(`${id}${k}`, id, `a${k}`))),
    ])!;
    const l = layoutMind(tree, sized());
    const all = [...l.nodes.values()];
    expect(all).toHaveLength(1 + 6 + 40 + 15);
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const p = all[i]!, q = all[j]!;
        const apart = p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y;
        expect(apart, `${p.id} and ${q.id} overlap`).toBe(true);
      }
    }
    const centre = (id: string) => { const p = l.nodes.get(id)!; return { x: p.x + p.w / 2, y: p.y + p.h / 2 }; };
    const mains = ids.map(centre);
    expect(mains.some((m) => m.x > 50) && mains.some((m) => m.x < -50)).toBe(true);
    expect(mains.some((m) => m.y > 10) && mains.some((m) => m.y < -10)).toBe(true);
    // the first main branch is at the top
    expect(centre("a").y).toBeLessThan(0);
    // the tree as drawn is the data's, and every node has its line
    expect(l.nodes.get("r")!.kids).toEqual(ids);
    expect(l.edges).toHaveLength(all.length - 1);
    // wider than tall, like a screen, and far less tall than one column of the big branch
    expect(l.bounds.w).toBeGreaterThan(l.bounds.h);
    expect(l.bounds.h).toBeLessThan(40 * 28);
  });

  it("draws a radial map the same however it got there, and meets a node right above or below its parent top to bottom", () => {
    const make = () => mindTree([
      node("r", null, "a0", { layout: "radial" }),
      ...["a", "b", "c", "d"].map((id, i) => node(id, "r", `a${i}`)),
      ...["a", "b", "c", "d"].flatMap((id) => [1, 2, 3, 4].map((k) => node(`${id}${k}`, id, `a${k}`))),
    ])!;
    const big = (id: string) => (id === "a1" ? { w: 300, h: 60 } : { w: 100, h: 20 });
    layoutMind(make(), sized());
    const after = layoutMind(make(), big);
    layoutMind(make(), () => ({ w: 50, h: 20 }));
    const fresh = layoutMind(make(), big);
    expect([...after.nodes.values()]).toEqual([...fresh.nodes.values()]);
    expect(after.edges).toEqual(fresh.edges);
    // the first main branch is straight above the centre: its line runs from the centre's top to its bottom
    const a = after.nodes.get("a")!, rr = after.nodes.get("r")!;
    expect(a.x < rr.x + rr.w && a.x + a.w > rr.x).toBe(true);
    expect(after.edges.find((e) => e.to === "a")!.d.startsWith(`M0 ${rr.y}`)).toBe(true);
  });

  it("keeps a radial map's folded branches as one node with its count", () => {
    const tree = mindTree([node("r", null, "a0", { layout: "radial" }), node("a", "r", "a1", { folded: true }), node("a1", "a", "a1"), node("b", "r", "a2")])!;
    const l = layoutMind(tree, sized());
    expect(l.nodes.has("a1")).toBe(false);
    expect(l.nodes.get("a")!.hidden).toBe(1);
  });

  it("grows everything to the right when the centre says so", () => {
    const tree = mindTree([node("r", null, "a0", { layout: "right" }), node("a", "r", "a1"), node("b", "r", "a2"), node("c", "r", "a3")])!;
    const l = layoutMind(tree, sized());
    expect(["a", "b", "c"].map((id) => l.nodes.get(id)!.side)).toEqual([1, 1, 1]);
  });

  it("stacks children centred on their parent, each branch as tall as what it holds", () => {
    const tree = mindTree([
      node("r", null, "a0", { layout: "right" }), node("a", "r", "a1"), node("b", "r", "a2"),
      node("a1", "a", "a1"), node("a2", "a", "a2"), node("a3", "a", "a3"),
    ])!;
    const l = layoutMind(tree, sized());
    const at = (id: string) => l.nodes.get(id)!;
    expect(at("a1").x).toBe(at("a").x + 100 + GAP);
    expect(at("a2").y - at("a1").y).toBe(20 + SPACING);
    // a is in the middle of its three children
    expect(at("a").y + 10).toBe(at("a2").y + 10);
    // b sits below a's whole block
    expect(at("b").y).toBe(at("a1").y + 3 * 20 + 2 * SPACING + MAIN_SPACING);
  });

  it("colours main branches in turn unless one has its own, and their branches after them", () => {
    const tree = mindTree([node("r", null, "a0"), node("a", "r", "a1"), node("b", "r", "a2", { color: "red" }), node("c", "r", "a3"), node("b1", "b", "a1")])!;
    const l = layoutMind(tree, sized());
    expect(l.nodes.get("a")!.color).toBe(AUTO_COLORS[0]);
    expect(l.nodes.get("b")!.color).toBe("red");
    expect(l.nodes.get("c")!.color).toBe(AUTO_COLORS[2]);
    expect(l.nodes.get("b1")!.color).toBe("red");
    expect(l.nodes.get("r")!.color).toBeUndefined();
  });

  it("does not draw what a folded branch holds, but counts it, unless that branch is opened this time", () => {
    const nodes = [node("r", null, "a0"), node("a", "r", "a1", { folded: true }), node("a1", "a", "a1"), node("a2", "a", "a2"), node("x", "a1", "a1")];
    const tree = mindTree(nodes)!;
    const folded = layoutMind(tree, sized());
    expect(folded.order).toEqual(["r", "a"]);
    expect(folded.nodes.get("a")).toMatchObject({ hidden: 3, open: false, kids: [] });
    expect(folded.edges.map((e) => e.to)).toEqual(["a"]);
    // the badge sits beside its outer side, and counts in the bounds
    const a = folded.nodes.get("a")!;
    expect(badgeAt(a).x).toBeGreaterThan(a.x + a.w);
    expect(folded.bounds.x + folded.bounds.w).toBeGreaterThanOrEqual(badgeAt(a).x + BADGE);
    const opened = layoutMind(tree, sized(), new Set(["a"]));
    expect(opened.order).toEqual(["r", "a", "a1", "x", "a2"]);
    expect(opened.nodes.get("a")!.hidden).toBeUndefined();
  });

  it("joins a main branch at the middle of its side, and a deeper node at its underline", () => {
    const tree = mindTree([node("r", null, "a0", { layout: "right" }), node("a", "r", "a1"), node("a1", "a", "a1")])!;
    const l = layoutMind(tree, sized());
    const a = l.nodes.get("a")!;
    const a1 = l.nodes.get("a1")!;
    const toA = l.edges.find((e) => e.to === "a")!;
    expect(toA.main).toBe(true);
    expect(toA.d.startsWith("M50 0C")).toBe(true);
    expect(toA.d.endsWith(`${a.x} ${a.y + 10}`)).toBe(true);
    const toA1 = l.edges.find((e) => e.to === "a1")!;
    expect(toA1.main).toBe(false);
    expect(toA1.d.endsWith(`${a1.x} ${a1.y + 20}`)).toBe(true);
  });

  it("lays out a map with nothing but its centre, and measures what it is given", () => {
    const tree = mindTree([node("r", null, "a0")])!;
    const l = layoutMind(tree, (id) => (id === "r" ? { w: 80, h: 40 } : undefined));
    expect(l.bounds).toEqual({ x: -40, y: -20, w: 80, h: 40 });
    expect(l.edges).toEqual([]);
  });
});
