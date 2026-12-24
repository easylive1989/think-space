import { describe, it, expect } from "vitest";
import { compose, createElementDoc, invertChanges, sameItem, type DiagramItem } from "../src/diagram/element-doc";
import { mergeRemote } from "../src/diagram/remote";

const item = (id: string, kind: string, text = id, data: unknown = { n: 1 }): DiagramItem => ({ id, kind, text, data });
const base = () => [item("a", "node"), item("b", "node"), item("l", "link", "是", { from: "a", to: "b" })];

describe("a diagram as this tab has it", () => {
  it("keeps each element's kind, words and data, and draws what is live", () => {
    const doc = createElementDoc(base(), (live) => live.map((e) => e.id).sort().join(","));
    expect(doc.structure()).toBe("a,b,l");
    doc.apply([{ id: "l", before: doc.get("l")!, after: null }]);
    expect(doc.structure()).toBe("a,b");
    expect(doc.get("l")!.deleted).toBe(true);
    expect(doc.get("a")).toMatchObject({ id: "a", kind: "node", text: "a" });
    // a copy of an element as saved: never this tab's version or mark
    doc.apply([{ id: "c", before: null, after: { ...item("c", "node"), v: 99, deleted: true } as never }]);
    expect(doc.get("c")!.deleted).toBeUndefined();
  });

  it("undoes, redoes, and records an edit made in steps as one", () => {
    const doc = createElementDoc(base(), (live) => live.length);
    const made = [{ id: "n", before: null, after: item("n", "node", "") }];
    doc.apply(made, { history: false });
    const typed = [{ id: "n", before: item("n", "node", ""), after: item("n", "node", "新") }];
    doc.apply(typed, { history: false });
    doc.record([...made, ...typed]);
    expect(doc.structure()).toBe(4);
    expect(doc.undo()).toEqual([{ id: "n", before: item("n", "node", "新"), after: null }]);
    expect(doc.structure()).toBe(3);
    doc.redo();
    expect(doc.get("n")!.text).toBe("新");
    expect(doc.canRedo()).toBe(false);
  });

  it("composes changes to one per element, dropping what ends as it began, and inverts them", () => {
    const a = item("a", "node");
    expect(compose([{ id: "a", before: a, after: { ...a, text: "x" } }, { id: "a", before: { ...a, text: "x" }, after: a }])).toEqual([]);
    // another kind is another element
    expect(sameItem(item("a", "node"), item("a", "link"))).toBe(false);
    const changes = [{ id: "a", before: null, after: a }, { id: "b", before: item("b", "node"), after: null }];
    expect(invertChanges(changes)).toEqual([{ id: "b", before: null, after: item("b", "node") }, { id: "a", before: a, after: null }]);
  });
});

describe("a diagram brought up to the server's", () => {
  const plain = (e: DiagramItem) => ({ id: e.id, kind: e.kind, text: e.text, data: e.data });
  it("takes what changed there, drops what was deleted there, and counts what changed here too", () => {
    const doc = createElementDoc(base(), () => null);
    doc.apply([{ id: "a", before: doc.get("a")!, after: item("a", "node", "這裡改") }]);
    const server = [
      { ...item("a", "node", "別處改"), version: 2 },
      { ...item("l", "link", "否", { from: "a", to: "b" }), version: 2 },
      { ...item("m", "link", "", { from: "b", to: "a" }), version: 1 },
    ];
    const m = mergeRemote({ local: doc.all(), server, knownVersion: (id) => (id === "m" ? undefined : 1), isUnsaved: (id) => id === "a", plain });
    expect(m.changes.map((c) => [c.id, c.after?.text ?? null])).toEqual([["a", "別處改"], ["l", "否"], ["m", ""], ["b", null]]);
    expect(m.conflicts).toBe(1);
    expect(m.adopt).toEqual([{ id: "a", serverVersion: 2 }, { id: "l", serverVersion: 2 }, { id: "m", serverVersion: 1 }, { id: "b", serverVersion: 2 }]);
  });
});
