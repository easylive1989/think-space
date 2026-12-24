import { describe, expect, it } from "vitest";
import {
  DraftError, MIND_ADD_MAX, MIND_TEXT_MAX, MindDraft, mindNodeData, mindTree, type ElementRecord, type MindNode, type MindNodeData, type SaveBatch,
} from "../src";

const rec = (id: string, parent: string | null, order: string, more: Partial<MindNodeData> = {}, version = 1): ElementRecord => ({
  id, spaceId: "s", kind: "node", text: id, data: { type: "mind", parent, order, ...more }, version, updatedAt: 0, deleted: false,
} as unknown as ElementRecord);
/** r ─ a ─ a1, a2 ; r ─ b (version 3) */
const base = () => [rec("r", null, "a0"), rec("a", "r", "a1"), rec("b", "r", "a2", {}, 3), rec("a1", "a", "a1"), rec("a2", "a", "a2")];

/** the map once the batch is saved, as nested [text, children] */
function after(records: ElementRecord[], batch: SaveBatch): unknown {
  const map = new Map<string, MindNode>(records.map((r) => [r.id, { id: r.id, text: r.text, data: r.data as MindNodeData }]));
  for (const u of batch.upserts) map.set(u.id, { id: u.id, text: u.text, data: u.data as MindNodeData });
  for (const id of batch.deletes) map.delete(id);
  const tree = mindTree([...map.values()])!;
  const walk = (n: MindNode): unknown => {
    const kids = tree.childrenOf.get(n.id) ?? [];
    return kids.length ? [n.text, kids.map(walk)] : n.text;
  };
  return walk(tree.root);
}
const thrown = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(DraftError);
    return (err as Error).message;
  }
  throw new Error("did not throw");
};

describe("MindDraft: adding", () => {
  it("adds nested branches at the end of a node's children, each a node the server takes", () => {
    const records = base();
    const d = new MindDraft(records);
    const ids = d.add("a", [{ text: "甲", ref: "x", children: [{ text: "甲一", children: [{ text: "甲一一" }] }, { text: "甲二" }] }, { text: "乙" }]);
    expect(ids).toHaveLength(2);
    const batch = d.batch();
    expect(after(records, batch)).toEqual(["r", [["a", ["a1", "a2", ["甲", [["甲一", ["甲一一"]], "甲二"]], "乙"]], "b"]]);
    expect(batch.atomic).toBe(true);
    for (const u of batch.upserts) {
      expect(u.kind).toBe("node");
      expect(mindNodeData(u.data), JSON.stringify(u.data)).toBeTruthy();
      expect(batch.base![u.id]).toBe(0);
    }
    expect(d.created.map((c) => c.ref)).toEqual(["x", undefined, undefined, undefined, undefined]);
    expect(d.created[0]!.id).toBe(ids[0]);
  });

  it("puts them after a child, first (after: null), and under a node added before by its ref", () => {
    const records = base();
    const d = new MindDraft(records);
    d.add("a", [{ text: "中" }], { after: "a1" });
    d.add("a", [{ text: "前" }], { after: null });
    d.add("r", [{ text: "新", ref: "n" }]);
    d.add("n", [{ text: "新的子" }]);
    d.add("n", [{ text: "新的頭" }], { after: null });
    expect(after(records, d.batch())).toEqual(["r", [["a", ["前", "a1", "中", "a2"]], "b", ["新", ["新的頭", "新的子"]]]]);
  });

  it("opens a folded node it adds under, with that node's version as its base", () => {
    const records = [rec("r", null, "a0"), rec("a", "r", "a1", { folded: true }, 4), rec("a1", "a", "a1")];
    const d = new MindDraft(records);
    d.add("a", [{ text: "x" }]);
    const batch = d.batch();
    const a = batch.upserts.find((u) => u.id === "a")!;
    expect((a.data as MindNodeData).folded).toBeUndefined();
    expect(batch.base!.a).toBe(4);
  });

  it("refuses what it cannot add, and adds none of it", () => {
    const d = new MindDraft(base());
    const many = Array.from({ length: MIND_ADD_MAX + 1 }, (_, i) => ({ text: `n${i}` }));
    expect(thrown(() => d.add("a", many))).toContain(`${MIND_ADD_MAX}`);
    expect(thrown(() => d.add("nope", [{ text: "x" }]))).toContain("nope");
    expect(thrown(() => d.add("a", [{ text: "x" }], { after: "b" }))).toContain("b");
    expect(thrown(() => d.add("a", [{ text: "ok" }, { text: "字".repeat(MIND_TEXT_MAX + 1) }]))).toContain(`${MIND_TEXT_MAX}`);
    expect(thrown(() => d.add("a", [{ text: "ok", children: [{ text: "  " }] }]))).toContain("空");
    expect(thrown(() => d.add("a", [{ text: "x", ref: "dup" }, { text: "y", ref: "dup" }]))).toContain("dup");
    expect(d.batch().upserts).toEqual([]);
    expect(d.created).toEqual([]);
  });

  it("keeps keys short however many go into one gap", () => {
    const records = base();
    const d = new MindDraft(records);
    let last = "a1";
    for (let i = 0; i < 300; i++) [last] = d.add("a", [{ text: `n${i}` }], { after: last }) as [string];
    const batch = d.batch();
    for (const u of batch.upserts) expect((u.data as MindNodeData).order.length).toBeLessThanOrEqual(48);
    const shape = after(records, batch) as [string, [string, string[]][]];
    expect(shape[1][0]![1]).toEqual(["a1", ...Array.from({ length: 300 }, (_, i) => `n${i}`), "a2"]);
  });
});

describe("MindDraft: changing", () => {
  it("changes a node's words, with the version it was read at as its base", () => {
    const records = base();
    const d = new MindDraft(records);
    d.update("b", 3, { text: "乙\n第二行" });
    const batch = d.batch();
    expect(batch.upserts).toHaveLength(1);
    expect(batch.upserts[0]).toMatchObject({ id: "b", kind: "node", text: "乙\n第二行" });
    expect(batch.base).toEqual({ b: 3 });
    d.update("a", 9, { text: "甲" });
    expect(d.batch().base!.a).toBe(9);
  });

  it("refuses words too long or empty", () => {
    const d = new MindDraft(base());
    expect(thrown(() => d.update("a", 1, { text: "字".repeat(MIND_TEXT_MAX + 1) }))).toContain(`${MIND_TEXT_MAX}`);
    expect(thrown(() => d.update("a", 1, { text: " \n " }))).toContain("空");
    expect(thrown(() => d.update("nope", 1, { text: "x" }))).toContain("nope");
    expect(d.batch().upserts).toEqual([]);
  });

  it("moves a branch under another node, or among its siblings", () => {
    const records = base();
    const d = new MindDraft(records);
    d.update("a2", 1, { parent: "b" });
    d.update("a1", 1, { parent: "r", after: "a" });
    d.update("b", 3, { after: null });
    expect(after(records, d.batch())).toEqual(["r", [["b", ["a2"]], "a", "a1"]]);
  });

  it("leaves a node where it is when told its own parent again", () => {
    const d = new MindDraft(base());
    d.update("a1", 1, { parent: "a", text: "改" });
    expect((d.batch().upserts[0]!.data as MindNodeData).order).toBe("a1");
  });

  it("never moves the centre, nor a branch under itself", () => {
    const d = new MindDraft(base());
    expect(thrown(() => d.update("r", 1, { parent: "a" }))).toContain("中心");
    expect(thrown(() => d.update("a", 1, { parent: "a1" }))).toContain("底下");
    expect(thrown(() => d.update("a", 1, { parent: "a" }))).toContain("底下");
    expect(thrown(() => d.update("a1", 1, { parent: "r", after: "a2" }))).toContain("a2");
    expect(d.batch().upserts).toEqual([]);
  });

  it("colours only a main branch, and takes a colour away with null", () => {
    const records = [rec("r", null, "a0"), rec("a", "r", "a1", { color: "red" }), rec("a1", "a", "a1")];
    const d = new MindDraft(records);
    d.update("a", 1, { color: null });
    expect((d.batch().upserts[0]!.data as MindNodeData).color).toBeUndefined();
    d.update("a", 1, { color: "blue" });
    expect((d.batch().upserts[0]!.data as MindNodeData).color).toBe("blue");
    expect(thrown(() => d.update("a1", 1, { color: "green" }))).toContain("主分支");
    expect(thrown(() => d.update("a", 1, { color: "teal" as never }))).toContain("teal");
    // a node made a main branch by the same change may take one
    d.update("a1", 1, { parent: "r", color: "green" });
    expect((d.batch().upserts.find((u) => u.id === "a1")!.data as MindNodeData).color).toBe("green");
  });

  it("folds only a node with children, and lays out only the centre", () => {
    const records = base();
    const d = new MindDraft(records);
    d.update("a", 1, { folded: true });
    expect((d.batch().upserts[0]!.data as MindNodeData).folded).toBe(true);
    d.update("a", 1, { folded: false });
    expect((d.batch().upserts[0]!.data as MindNodeData).folded).toBeUndefined();
    expect(thrown(() => d.update("b", 3, { folded: true }))).toContain("子節點");
    d.update("r", 1, { layout: "right" });
    expect((d.batch().upserts.find((u) => u.id === "r")!.data as MindNodeData).layout).toBe("right");
    d.update("r", 1, { layout: "radial" });
    expect((d.batch().upserts.find((u) => u.id === "r")!.data as MindNodeData).layout).toBe("radial");
    d.update("r", 1, { layout: "balanced" });
    expect((d.batch().upserts.find((u) => u.id === "r")!.data as MindNodeData).layout).toBeUndefined();
    expect(thrown(() => d.update("a", 1, { layout: "right" }))).toContain("中心");
  });

  it("takes back the whole change when one part of it fails", () => {
    const d = new MindDraft(base());
    expect(thrown(() => d.update("a1", 1, { text: "改了", color: "red" }))).toContain("主分支");
    expect(d.batch().upserts).toEqual([]);
  });
});

describe("MindDraft: deleting", () => {
  it("deletes nodes with their branches, each based on the version read", () => {
    const records = base();
    const d = new MindDraft(records);
    d.expect("b", 2);
    expect(d.remove(["a", "b"]).sort()).toEqual(["a", "a1", "a2", "b"]);
    const batch = d.batch();
    expect(batch.deletes.sort()).toEqual(["a", "a1", "a2", "b"]);
    expect(batch.base).toMatchObject({ a: 1, a1: 1, a2: 1, b: 2 });
    expect(after(records, batch)).toEqual("r");
  });

  it("never deletes the centre", () => {
    const d = new MindDraft(base());
    expect(thrown(() => d.remove(["a", "r"]))).toContain("中心");
    expect(d.batch().deletes).toEqual([]);
  });

  it("simply does not add what it added and then deleted", () => {
    const records = base();
    const d = new MindDraft(records);
    const [x] = d.add("b", [{ text: "x", ref: "x", children: [{ text: "y" }] }]);
    d.remove([x!]);
    expect(d.batch()).toMatchObject({ upserts: [], deletes: [] });
    expect(d.created).toEqual([]);
  });
});
