import { describe, it, expect } from "vitest";
import { buildMindNode, mindTree, parseOutline, type MindNode } from "@think/shared";
import {
  addChild, addSibling, branchIds, invert, moveBranch, pasteOutline, removeBranches, setColor, setFolded, setLayout, setText,
  shiftBranch, topmost, type Change,
} from "../src/mindmap/tree-ops";

const node = (id: string, parent: string | null, order: string, extra: Partial<MindNode["data"]> = {}): MindNode => {
  const n = buildMindNode({ id, text: id, parent, order });
  return { ...n, data: { ...n.data, ...extra } };
};
/** r ─ a ─ a1, a2 ; r ─ b */
const base = () => [node("r", null, "a0"), node("a", "r", "a1"), node("b", "r", "a2"), node("a1", "a", "a1"), node("a2", "a", "a2")];
const treeOf = (nodes: MindNode[]) => mindTree(nodes)!;
/** the map after the changes */
function apply(nodes: MindNode[], changes: Change[]): MindNode[] {
  const map = new Map(nodes.map((n) => [n.id, n]));
  for (const c of changes) {
    if (c.after) map.set(c.id, c.after);
    else map.delete(c.id);
  }
  return [...map.values()];
}
/** each node's children as drawn, by id */
const shape = (nodes: MindNode[]) => {
  const t = treeOf(nodes);
  return Object.fromEntries([...t.childrenOf].map(([id, kids]) => [id, kids.map((k) => k.id)]));
};

describe("order keys", () => {
  // the server takes keys of at most 64 characters
  const keysOf = (nodes: MindNode[], parent: string) => treeOf(nodes).childrenOf.get(parent)!.map((k) => k.data.order);

  it("stay short however many nodes go into the same gap", () => {
    let nodes = [node("r", null, "a0"), node("x", "r", "a1"), node("z", "r", "a2")];
    let last = "x";
    for (let i = 0; i < 400; i++) {
      const id = `n${i}`;
      nodes = apply(nodes, addSibling(treeOf(nodes), last, id));
      last = id;
    }
    const kids = treeOf(nodes).childrenOf.get("r")!.map((k) => k.id);
    expect(kids).toEqual(["x", ...Array.from({ length: 400 }, (_, i) => `n${i}`), "z"]);
    expect(Math.max(...keysOf(nodes, "r").map((k) => k.length))).toBeLessThanOrEqual(48);
  });

  it("stay short when branches are moved into the same gap again and again", () => {
    let nodes = [node("r", null, "a0"), node("x", "r", "a1"), node("z", "r", "a2"), node("p", "r", "a3")];
    for (let i = 0; i < 400; i++) {
      const id = `n${i}`;
      nodes = apply(nodes, [{ id, before: null, after: node(id, "p", `a${i.toString(36)}`) }]);
      nodes = apply(nodes, moveBranch(treeOf(nodes), id, "r", "z")!);
    }
    const kids = treeOf(nodes).childrenOf.get("r")!.map((k) => k.id);
    expect(kids).toEqual(["x", ...Array.from({ length: 400 }, (_, i) => `n${i}`), "z", "p"]);
    expect(Math.max(...keysOf(nodes, "r").map((k) => k.length))).toBeLessThanOrEqual(48);
  });
});

describe("adding nodes", () => {
  it("adds a child at the end, unfolding a folded parent", () => {
    const nodes = base().map((n) => (n.id === "a" ? { ...n, data: { ...n.data, folded: true as const } } : n));
    const changes = addChild(treeOf(nodes), "a", "n1", "新的");
    const after = apply(nodes, changes);
    expect(shape(after).a).toEqual(["a1", "a2", "n1"]);
    expect(after.find((n) => n.id === "a")!.data.folded).toBeUndefined();
    expect(after.find((n) => n.id === "n1")!.text).toBe("新的");
  });

  it("adds a sibling right after a node, and a child of the centre when asked for one of its siblings", () => {
    const nodes = base();
    expect(shape(apply(nodes, addSibling(treeOf(nodes), "a1", "n1"))).a).toEqual(["a1", "n1", "a2"]);
    expect(shape(apply(nodes, addSibling(treeOf(nodes), "r", "n1"))).r).toEqual(["a", "b", "n1"]);
  });

  it("adds after a node even when two siblings share its key (two tabs added at once)", () => {
    const nodes = [node("r", null, "a0"), node("x", "r", "a1"), node("y", "r", "a1"), node("z", "r", "a2")];
    expect(shape(apply(nodes, addSibling(treeOf(nodes), "y", "n1"))).r).toEqual(["x", "y", "n1", "z"]);
  });
});

describe("changing nodes", () => {
  it("changes the words, and nothing when they are the same", () => {
    expect(setText(treeOf(base()), "a", "改")).toEqual([{ id: "a", before: base()[1], after: { ...base()[1], text: "改" } }]);
    expect(setText(treeOf(base()), "a", "a")).toEqual([]);
  });

  it("folds only a node with children, and unfolds it", () => {
    const t = treeOf(base());
    expect(setFolded(t, "b", true)).toEqual([]);
    const folded = apply(base(), setFolded(t, "a", true));
    expect(folded.find((n) => n.id === "a")!.data.folded).toBe(true);
    const open = apply(folded, setFolded(treeOf(folded), "a", false));
    expect("folded" in open.find((n) => n.id === "a")!.data).toBe(false);
  });

  it("colours main branches only, and lays the map out to the right or both sides", () => {
    const t = treeOf(base());
    expect(setColor(t, "a1", "red")).toEqual([]);
    expect(apply(base(), setColor(t, "a", "red")).find((n) => n.id === "a")!.data.color).toBe("red");
    const right = apply(base(), setLayout(t, "right"));
    expect(right.find((n) => n.id === "r")!.data.layout).toBe("right");
    expect("layout" in apply(right, setLayout(treeOf(right), undefined)).find((n) => n.id === "r")!.data).toBe(false);
  });
});

describe("removing", () => {
  it("removes a node with everything below it, never the centre", () => {
    const changes = removeBranches(treeOf(base()), ["a", "r"]);
    expect(changes.map((c) => c.id).sort()).toEqual(["a", "a1", "a2"]);
    expect(changes.every((c) => c.after === null)).toBe(true);
  });

  it("lists each branch once, and the topmost of a selection", () => {
    const t = treeOf(base());
    expect(branchIds(t, ["a", "a1"]).sort()).toEqual(["a", "a1", "a2"]);
    expect(topmost(t, ["a1", "a", "b"])).toEqual(["a", "b"]);
  });
});

describe("moving", () => {
  it("moves a branch under another node, before a child of it or at the end", () => {
    const t = treeOf(base());
    expect(shape(apply(base(), moveBranch(t, "b", "a", "a2")!)).a).toEqual(["a1", "b", "a2"]);
    expect(shape(apply(base(), moveBranch(t, "b", "a", null)!)).a).toEqual(["a1", "a2", "b"]);
    expect(shape(apply(base(), moveBranch(t, "a2", "a", "a1")!)).a).toEqual(["a2", "a1"]);
  });

  it("will not move the centre, or a branch under itself; a move to where it is changes nothing", () => {
    const t = treeOf(base());
    expect(moveBranch(t, "r", "a", null)).toBeNull();
    expect(moveBranch(t, "a", "a1", null)).toBeNull();
    expect(moveBranch(t, "a", "a", null)).toBeNull();
    expect(moveBranch(t, "a1", "a", "a2")).toEqual([]);
    expect(moveBranch(t, "a2", "a", null)).toEqual([]);
  });

  it("shifts a branch among its siblings, and not past either end", () => {
    const t = treeOf(base());
    expect(shape(apply(base(), shiftBranch(t, "a1", 1)!)).a).toEqual(["a2", "a1"]);
    expect(shape(apply(base(), shiftBranch(t, "a2", -1)!)).a).toEqual(["a2", "a1"]);
    expect(shiftBranch(t, "a1", -1)).toBeNull();
    expect(shiftBranch(t, "r", 1)).toBeNull();
  });

  it("moves a node hung from the centre (its parent gone) where it is drawn", () => {
    const nodes = [...base(), node("o", "gone", "a1")];
    expect(shape(apply(nodes, moveBranch(treeOf(nodes), "o", "b", null)!)).b).toEqual(["o"]);
  });
});

describe("pasting", () => {
  it("adds pasted lines as branches at the end of the node's children", () => {
    let k = 0;
    const { items } = parseOutline("- 一\n  - 一之一\n- 二");
    const after = apply(base(), pasteOutline(treeOf(base()), "b", items, () => `p${++k}`));
    const s = shape(after);
    expect(s.b).toEqual(["p1", "p3"]);
    expect(s.p1).toEqual(["p2"]);
    expect(after.find((n) => n.id === "p2")!.text).toBe("一之一");
  });
});

describe("invert", () => {
  it("undoes what was done", () => {
    const nodes = base();
    const changes = [...addChild(treeOf(nodes), "b", "n1"), ...removeBranches(treeOf(nodes), ["a"])];
    const done = apply(nodes, changes);
    expect(apply(done, invert(changes)).sort((x, y) => x.id.localeCompare(y.id))).toEqual([...nodes].sort((x, y) => x.id.localeCompare(y.id)));
  });
});
