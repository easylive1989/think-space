import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import { buildMindNode, type ElementRecord, type MindNode } from "@think/shared";
import { compose, createMindDoc } from "../src/mindmap/mind-doc";
import { mergeRemote } from "../src/mindmap/remote";
import { docToNode, nodeExtensions, nodeToDoc } from "../src/diagram/node-doc";
import { addChild, removeBranches, setText } from "../src/mindmap/tree-ops";

const node = (id: string, parent: string | null, order: string, text = id): MindNode => buildMindNode({ id, text, parent, order });
const base = () => [node("r", null, "a0"), node("a", "r", "a1"), node("b", "r", "a2")];
const record = (n: MindNode, version: number): ElementRecord => ({ ...n, kind: "node", spaceId: "s", version, updatedAt: 0 });

describe("the map as this tab has it", () => {
  it("gives each change a new version, keeps deleted nodes for the save queue, and draws the rest", () => {
    const doc = createMindDoc(base());
    const v0 = doc.get("a")!.v;
    doc.apply(setText(doc.tree()!, "a", "改"));
    expect(doc.get("a")!.v).toBeGreaterThan(v0);
    doc.apply(removeBranches(doc.tree()!, ["b"]));
    expect(doc.get("b")!.deleted).toBe(true);
    expect(doc.all().map((n) => n.id).sort()).toEqual(["a", "b", "r"]);
    expect(doc.tree()!.childrenOf.get("r")!.map((n) => n.id)).toEqual(["a"]);
  });

  it("undoes and redoes, step by step", () => {
    const doc = createMindDoc(base());
    doc.apply(addChild(doc.tree()!, "a", "n1", "新"));
    doc.apply(setText(doc.tree()!, "n1", "新的"));
    expect(doc.undo()).not.toBeNull();
    expect(doc.get("n1")!.text).toBe("新");
    doc.undo();
    expect(doc.get("n1")!.deleted).toBe(true);
    expect(doc.undo()).toBeNull();
    doc.redo();
    expect(doc.get("n1")!.deleted).toBeUndefined();
    doc.redo();
    expect(doc.get("n1")!.text).toBe("新的");
    expect(doc.canRedo()).toBe(false);
  });

  it("records an edit made in steps as one", () => {
    const doc = createMindDoc(base());
    const made = addChild(doc.tree()!, "a", "n1");
    doc.apply(made, { history: false });
    const typed = setText(doc.tree()!, "n1", "一");
    doc.apply(typed, { history: false });
    const more = setText(doc.tree()!, "n1", "一二");
    doc.apply(more, { history: false });
    doc.record([...made, ...typed, ...more]);
    doc.undo();
    expect(doc.get("n1")!.deleted).toBe(true);
    expect(doc.canUndo()).toBe(false);
    // nothing that ends as it began is a step
    expect(compose([...setText(doc.tree()!, "a", "x"), { id: "a", before: { ...doc.get("a")!, text: "x" }, after: doc.get("a")! }])).toEqual([]);
  });

  it("takes changes made elsewhere without a way to undo them", () => {
    const doc = createMindDoc(base());
    doc.apply(setText(doc.tree()!, "a", "改"));
    doc.replace([{ id: "b", before: doc.get("b")!, after: null }]);
    expect(doc.canUndo()).toBe(false);
    expect(doc.tree()!.byId.has("b")).toBe(false);
  });
});

describe("changes made elsewhere", () => {
  const local = () => createMindDoc(base()).all();
  const versions: Record<string, number> = { r: 1, a: 1, b: 1 };

  it("takes newer nodes and new ones, leaves what it has, and drops those deleted there", () => {
    const server = [record(node("r", null, "a0"), 1), record(node("a", "r", "a1", "別處改的"), 2), record(node("c", "r", "a3"), 1)];
    const m = mergeRemote({ local: local(), server, knownVersion: (id) => versions[id], isUnsaved: () => false });
    expect(m.changes.map((c) => [c.id, c.after?.text ?? null])).toEqual([["a", "別處改的"], ["c", "c"], ["b", null]]);
    expect(m.adopt).toEqual([{ id: "a", serverVersion: 2 }, { id: "c", serverVersion: 1 }, { id: "b", serverVersion: 2 }]);
    expect(m.conflicts).toBe(0);
  });

  it("takes back a node deleted elsewhere and put back there, not counting it as changed here", () => {
    const doc = createMindDoc(base());
    // deleted elsewhere first: taken in, as saved
    doc.replace([{ id: "b", before: doc.get("b")!, after: null }]);
    const server = [record(node("r", null, "a0"), 1), record(node("a", "r", "a1"), 1), record(node("b", "r", "a2", "放回來的"), 3)];
    const m = mergeRemote({ local: doc.all(), server, knownVersion: (id) => (id === "b" ? 2 : versions[id]), isUnsaved: () => false });
    expect(m.changes.map((c) => [c.id, c.after?.text ?? null])).toEqual([["b", "放回來的"]]);
    expect(m.conflicts).toBe(0);
  });

  it("counts nodes changed here too, and leaves the one being typed in and the ones not saved yet", () => {
    const doc = createMindDoc(base());
    doc.apply(addChild(doc.tree()!, "r", "mine"));
    const server = [record(node("r", null, "a0", "中心"), 2), record(node("a", "r", "a1", "別處"), 2), record(node("b", "r", "a2", "也是"), 2)];
    const m = mergeRemote({
      local: doc.all(), server, knownVersion: (id) => versions[id], isUnsaved: (id) => id === "a", editing: "b",
    });
    expect(m.changes.map((c) => c.id)).toEqual(["r", "a"]);
    expect(m.conflicts).toBe(1);
  });
});

describe("a node's words in its editor", () => {
  it.each(["", "重點", "第一行\n第二行\n\n空一行", "看 [[c1|另一張]] 與 [[s-2|書名]]", "{{red|不是顏色}} **不是粗體**"])("round-trips %j", (text) => {
    const editor = new Editor({ extensions: nodeExtensions(), content: nodeToDoc(text) });
    try { expect(docToNode(editor.state.doc)).toBe(text); } finally { editor.destroy(); }
  });
});
