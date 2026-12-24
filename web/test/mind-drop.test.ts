import { describe, it, expect } from "vitest";
import { buildMindNode, mindTree, type MindNode } from "@think/shared";
import { layoutMind } from "../src/mindmap/layout";
import { dropTarget } from "../src/mindmap/drop";

const node = (id: string, parent: string | null, order: string, extra: Partial<MindNode["data"]> = {}): MindNode => {
  const n = buildMindNode({ id, text: id, parent, order });
  return { ...n, data: { ...n.data, ...extra } };
};
const sized = () => ({ w: 100, h: 20 });

describe("dropping dragged branches", () => {
  const nodes = [node("r", null, "a0", { layout: "right" }), node("a", "r", "a1"), node("b", "r", "a2"), node("a1", "a", "a1"), node("a2", "a", "a2")];
  const tree = mindTree(nodes)!;
  const l = layoutMind(tree, sized);
  const at = (id: string) => l.nodes.get(id)!;

  it("puts them under a node dropped on its middle, or beside it on its edges", () => {
    const a = at("a");
    expect(dropTarget(l, tree, ["b"], { x: a.x + 50, y: a.y + 10 })).toEqual({ kind: "child", parent: "a" });
    expect(dropTarget(l, tree, ["a2"], { x: at("a1").x + 50, y: at("a1").y + 2 })).toMatchObject({ kind: "between", parent: "a", before: "a1" });
    expect(dropTarget(l, tree, ["b"], { x: at("a1").x + 50, y: at("a1").y + 19 })).toMatchObject({ kind: "between", parent: "a", before: "a2" });
    expect(dropTarget(l, tree, ["b"], { x: at("a2").x + 50, y: at("a2").y + 19 })).toMatchObject({ kind: "between", parent: "a", before: null });
  });

  it("finds the gap beside a node, and never a place on a dragged branch", () => {
    const a1 = at("a1");
    expect(dropTarget(l, tree, ["b"], { x: a1.x + 50, y: a1.y + 20 + 3 })).toMatchObject({ kind: "between", before: "a2" });
    expect(dropTarget(l, tree, ["a"], { x: a1.x + 50, y: a1.y + 10 })).toBeNull();
    expect(dropTarget(l, tree, ["a"], { x: 5000, y: 5000 })).toBeNull();
    expect(dropTarget(l, tree, ["a"], { x: 0, y: 0 })).toEqual({ kind: "child", parent: "r" });
  });

  it("reads the left side's main branches bottom to top", () => {
    const both = mindTree([node("r", null, "a0"), node("a", "r", "a1"), node("b", "r", "a2"), node("c", "r", "a3"), node("d", "r", "a4")])!;
    const lb = layoutMind(both, sized);
    const c = lb.nodes.get("c")!;
    // c is drawn below d: above c is after it in the data
    expect(dropTarget(lb, both, ["a"], { x: c.x + 50, y: c.y + 2 })).toMatchObject({ kind: "between", parent: "r", before: "d" });
    expect(dropTarget(lb, both, ["a"], { x: c.x + 50, y: c.y + 19 })).toMatchObject({ kind: "between", parent: "r", before: "c" });
  });
});
