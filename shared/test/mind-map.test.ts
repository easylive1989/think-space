import { describe, expect, it } from "vitest";
import {
  buildMindNode, describeElement, fitsKind, isHeldType, mindMermaid, mindNodeData, mindOutline, mindTree, orderBetween, parseOutline,
  spaceBounds, WRITABLE_ELEMENT_KINDS, MIND_PASTE_MAX, type ElementRecord, type MindNode, type MindNodeData, type OutlineItem,
} from "../src";

const node = (id: string, parent: string | null, order: string, text = id, more: Partial<MindNodeData> = {}): MindNode =>
  ({ id, text, data: { type: "mind", parent, order, ...more } });

/** the tree as nested [text, children] for easy comparison */
const shape = (nodes: MindNode[]) => {
  const tree = mindTree(nodes)!;
  const walk = (n: MindNode): unknown => {
    const kids = tree.childrenOf.get(n.id) ?? [];
    return kids.length ? [n.text, kids.map(walk)] : n.text;
  };
  return walk(tree.root);
};

const texts = (items: OutlineItem[]): unknown => items.map((i) => (i.children.length ? [i.text, texts(i.children)] : i.text));

describe("mindNodeData", () => {
  it("takes a mind node's data, and nothing else", () => {
    expect(mindNodeData({ type: "mind", parent: null, order: "a0" })).toEqual({ type: "mind", parent: null, order: "a0" });
    expect(mindNodeData({ type: "mind", parent: "r1", order: "a1", color: "blue", folded: true })).toBeTruthy();
    expect(mindNodeData({ type: "mind", parent: null, order: "a0", layout: "right" })).toBeTruthy();
    expect(mindNodeData({ type: "mind", parent: null, order: "a0", layout: "radial" })).toBeTruthy();
    for (const bad of [
      null, "x", { type: "rectangle", parent: null, order: "a0" }, { type: "mind", order: "a0" },
      { type: "mind", parent: "bad id!", order: "a0" }, { type: "mind", parent: null, order: "" },
      { type: "mind", parent: null, order: "a0 " }, { type: "mind", parent: null, order: "a10" },
      { type: "mind", parent: "r", order: "a0", color: "teal" }, { type: "mind", parent: "r", order: "a0", folded: false },
      { type: "mind", parent: "r", order: "a0", layout: "left" }, { type: "mind", parent: "r", order: "a0", layout: "radial" }, { type: "mind", parent: "r", order: "a0", extra: 1 },
    ]) expect(mindNodeData(bad), JSON.stringify(bad)).toBeUndefined();
  });

  it("is a writable kind of its own, never one of Excalidraw's", () => {
    expect(WRITABLE_ELEMENT_KINDS).toContain("node");
    expect(fitsKind("node", { type: "mind", parent: null, order: "a0" })).toBe(true);
    expect(fitsKind("node", { type: "rectangle" })).toBe(false);
    expect(fitsKind("sticky", { type: "mind" })).toBe(false);
    expect(isHeldType("mind")).toBe(false);
  });

  it("builds a node element", () => {
    const n = buildMindNode({ text: "想法", parent: "r", order: "a1" });
    expect(n).toMatchObject({ kind: "node", text: "想法", data: { type: "mind", parent: "r", order: "a1" } });
    expect(n.id).toMatch(/^[A-Za-z0-9_-]{20}$/);
    expect(buildMindNode({ id: "x", text: "", parent: null, order: "a0", layout: "right" }).data).toEqual({ type: "mind", parent: null, order: "a0", layout: "right" });
  });
});

describe("mindTree", () => {
  it("orders children by their order, then id", () => {
    expect(shape([node("r", null, "a0"), node("c", "r", "a2"), node("a", "r", "a1"), node("b", "r", "a1"), node("d", "a", "a0")]))
      .toEqual(["r", [["a", ["d"]], "b", "c"]]);
  });

  it("puts a node whose parent is gone under the centre, with what is under it", () => {
    const tree = mindTree([node("r", null, "a0"), node("x", "gone", "a1"), node("y", "x", "a0")])!;
    expect(tree.parentOf.get("x")).toBe("r");
    expect(tree.parentOf.get("y")).toBe("x");
    expect(tree.childrenOf.get("r")!.map((n) => n.id)).toEqual(["x"]);
  });

  it("breaks a loop under the centre instead of losing it", () => {
    const tree = mindTree([node("r", null, "a0"), node("p", "q", "a0"), node("q", "p", "a1"), node("s", "s", "a2")])!;
    // cut in one place: the first of the loop hangs from the centre, the other stays under it
    expect([...tree.parentOf]).toEqual([["p", "r"], ["q", "p"], ["s", "r"]]);
    expect([...tree.byId.keys()].sort()).toEqual(["p", "q", "r", "s"]);
    const reached = new Set<string>();
    const walk = (id: string) => { reached.add(id); for (const c of tree.childrenOf.get(id) ?? []) walk(c.id); };
    walk("r");
    expect(reached.size).toBe(4);
  });

  it("keeps one centre: another node without a parent goes under it", () => {
    const tree = mindTree([node("b", null, "a1"), node("a", null, "a0")])!;
    expect(tree.root.id).toBe("a");
    expect(tree.parentOf.get("b")).toBe("a");
    expect(mindTree([])).toBeNull();
  });
});

describe("orderBetween", () => {
  it("makes keys that sort between their neighbours", () => {
    const a = orderBetween(null, null);
    const b = orderBetween(a, null);
    const mid = orderBetween(a, b);
    expect(a < mid && mid < b).toBe(true);
    expect(orderBetween(null, a) < a).toBe(true);
  });

  it("still gives a usable key next to keys it cannot read, or equal ones", () => {
    const k = orderBetween("a10", null);
    expect(k > "a10").toBe(true);
    expect(mindNodeData({ type: "mind", parent: "r", order: k })).toBeTruthy();
    const same = orderBetween("a1", "a1");
    expect(mindNodeData({ type: "mind", parent: "r", order: same })).toBeTruthy();
    expect(same >= "a1").toBe(true);
  });
});

describe("parseOutline", () => {
  it("reads lines indented with spaces or tabs as a tree", () => {
    expect(texts(parseOutline("A\n  B\n    C\n  D\nE").items)).toEqual([["A", [["B", ["C"]], "D"]], "E"]);
    expect(texts(parseOutline("A\n\tB\n\t\tC\n\tD").items)).toEqual([["A", [["B", ["C"]], "D"]]]);
  });

  it("reads a Markdown list, numbered lists and check boxes, and a line without a marker continues the one before", () => {
    const md = "- 第一\n  - 子項\n    接著寫\n* 第二\n1. 第三\n   2) 子二\n- [ ] 待辦\n- [x] 做完";
    expect(texts(parseOutline(md).items)).toEqual([["第一", ["子項\n接著寫"]], "第二", ["第三", ["子二"]], "待辦", "做完"]);
  });

  it("puts list items under the heading before them", () => {
    expect(texts(parseOutline("# 書\n- 一\n## 章\n- 二\n# 另一本").items)).toEqual([["書", ["一", ["章", ["二"]]]], "另一本"]);
  });

  it("skips blank lines, copes with uneven indentation, and stops at the limit", () => {
    expect(texts(parseOutline("\nA\n      B\n   C\n\n").items)).toEqual([["A", ["B", "C"]]]);
    const many = Array.from({ length: MIND_PASTE_MAX + 5 }, (_, i) => `line ${i}`).join("\n");
    const read = parseOutline(many);
    expect(read.items).toHaveLength(MIND_PASTE_MAX);
    expect(read.truncated).toBe(true);
    expect(parseOutline("  ").items).toEqual([]);
  });

  it("reads back what mindOutline writes", () => {
    const nodes = [node("r", null, "a0", "中心"), node("a", "r", "a0", "A\n第二行"), node("b", "a", "a0", "B"), node("c", "r", "a1", "C")];
    const tree = mindTree(nodes)!;
    expect(texts(parseOutline(mindOutline(tree)).items)).toEqual([["中心", [["A\n第二行", ["B"]], "C"]]]);
  });
});

describe("mindOutline", () => {
  const nodes = [node("r", null, "a0", "中心"), node("a", "r", "a0", "A\n第二行"), node("b", "a", "a0", "B"), node("c", "r", "a1", "C")];

  it("writes a Markdown list, a node's further lines under it", () => {
    expect(mindOutline(mindTree(nodes)!)).toBe("- 中心\n  - A\n    第二行\n    - B\n  - C\n");
  });

  it("writes a branch, with each node's words as given", () => {
    expect(mindOutline(mindTree(nodes)!, { from: ["a"], text: (n) => n.text.toUpperCase() })).toBe("- A\n  第二行\n  - B\n");
  });
});

describe("mindMermaid", () => {
  it("writes a mindmap with one root, the words quoted and what Mermaid reads escaped", () => {
    const nodes = [
      node("r", null, "a0", "中心 (a) [b]"), node("a", "r", "a0", 'say "hi" <b>#1</b> `x`'), node("b", "a", "a0", "兩\n行"),
      node("c", "r", "a1", "[[e1|名字]]"), node("d", "r", "a2", ""),
    ];
    expect(mindMermaid(mindTree(nodes)!, { text: (n) => n.text.replace(/\[\[[^|]*\|([^\]]*)\]\]/g, "$1") })).toBe([
      "mindmap",
      '  root("中心 (a) [b]")',
      '    n1["say #quot;hi#quot; #lt;b#gt;#35;1#lt;/b#gt; #96;x#96;"]',
      '      n2["兩<br>行"]',
      '    n3["名字"]',
      '    n4["（空白）"]',
      "",
    ].join("\n"));
  });
});

describe("reading a mind map's nodes (think read, read_space)", () => {
  const rec = (n: MindNode): ElementRecord => ({ ...n, kind: "node", spaceId: "s", version: 1, updatedAt: 0, deleted: false } as ElementRecord);

  it("lists a node by its words, its parent and its mentions", () => {
    expect(describeElement(rec(node("n", "r", "a0", "看 [[a1|文章]]")), false)).toEqual({ kind: "node", id: "n", text: "看 [[a1|文章]]", parent: "r", mentions: ["a1"] });
  });

  it("has no bounds for nodes, which have no place of their own", () => {
    expect(spaceBounds([rec(node("r", null, "a0"))])).toBeNull();
  });
});
