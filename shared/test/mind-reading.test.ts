import { describe, expect, it } from "vitest";
import { describeMindMap, type ElementRecord, type MindNodeData } from "../src";

const rec = (id: string, parent: string | null, order: string, more: Partial<MindNodeData> = {}, text = id, version = 1): ElementRecord => ({
  id, spaceId: "s", kind: "node", text, data: { type: "mind", parent, order, ...more }, version, updatedAt: 0, deleted: false,
} as unknown as ElementRecord);

describe("describeMindMap", () => {
  it("reads the map as the nested tree drawn, children in their order, with what update_nodes needs", () => {
    const records = [
      rec("b", "r", "a2", { color: "blue" }), rec("a2", "a", "a2"), rec("r", null, "a0", { layout: "right" }, "主題", 4),
      rec("a", "r", "a1", { folded: true }, "甲", 2), rec("a1", "a", "a1", {}, "看 [[x1|那篇]]"),
    ];
    expect(describeMindMap(records)).toEqual({
      root: {
        id: "r", version: 4, text: "主題", layout: "right", children: [
          { id: "a", version: 2, text: "甲", folded: true, children: [
            { id: "a1", version: 1, text: "看 [[x1|那篇]]", mentions: ["x1"] },
            { id: "a2", version: 1, text: "a2" },
          ] },
          { id: "b", version: 1, text: "b", color: "blue" },
        ],
      },
    });
  });

  it("cuts long words unless asked for all of them", () => {
    const long = "字".repeat(250);
    const records = [rec("r", null, "a0"), rec("a", "r", "a1", {}, long)];
    expect(describeMindMap(records)!.root.children![0]).toMatchObject({ text: `${"字".repeat(200)}…`, truncated: true });
    expect(describeMindMap(records, { full: true })!.root.children![0]).toEqual({ id: "a", version: 1, text: long });
  });

  it("hangs a node whose parent is gone from the centre, as it is drawn", () => {
    const records = [rec("r", null, "a0"), rec("lost", "gone", "a1"), rec("x", "y", "a2"), rec("y", "x", "a3")];
    const root = describeMindMap(records)!.root;
    expect(root.children!.map((c) => c.id)).toEqual(["lost", "x"]);
    expect(root.children![1]!.children!.map((c) => c.id)).toEqual(["y"]);
  });

  it("lists the upper levels first when there are too many, and says what is not listed", () => {
    const records = [rec("r", null, "a0"), rec("a", "r", "a1"), rec("b", "r", "a2"), rec("a1", "a", "a1"), rec("a2", "a", "a2"), rec("a11", "a1", "a1")];
    expect(describeMindMap(records, { max: 3 })).toEqual({
      root: { id: "r", version: 1, text: "r", children: [{ id: "a", version: 1, text: "a", more: 3 }, { id: "b", version: 1, text: "b" }] },
      omitted: 3,
    });
  });

  it("reads one branch, and nothing when there is no such node", () => {
    const records = [rec("r", null, "a0"), rec("a", "r", "a1"), rec("a1", "a", "a1"), rec("b", "r", "a2")];
    expect(describeMindMap(records, { from: "a" })).toEqual({
      root: { id: "a", version: 1, text: "a", children: [{ id: "a1", version: 1, text: "a1" }] },
    });
    expect(describeMindMap(records, { from: "nope" })).toBeNull();
    expect(describeMindMap([])).toBeNull();
  });
});
