import { describe, expect, it } from "vitest";
import { buildLoopChart, buildLoopLink, buildLoopNode, describeLoopDiagram, loopKey, PREVIEW, type ElementRecord, type LoopItem } from "../src";

const rec = (it: LoopItem, version = 1): ElementRecord => ({ ...it, spaceId: "s", version, updatedAt: 0, deleted: false } as unknown as ElementRecord);

function records(): ElementRecord[] {
  return [
    rec(buildLoopChart({ id: "chart", loops: { [loopKey(["l1", "l2"])]: { name: "成長引擎", hidden: true } } }), 5),
    rec(buildLoopNode({ id: "rd", text: "閱讀量​", order: "a0", color: "green" }), 2),
    rec(buildLoopNode({ id: "id", text: "想法，見 [[art|文章]]", order: "a1" })),
    rec(buildLoopNode({ id: "tm", text: "長".repeat(PREVIEW + 5), order: "a2" })),
    rec(buildLoopLink({ id: "l1", from: "rd", to: "id", order: "a3" })),
    rec(buildLoopLink({ id: "l2", from: "id", to: "rd", order: "a4", delay: true }), 3),
    rec(buildLoopLink({ id: "l3", from: "id", to: "tm", order: "a5", sign: "-" })),
    rec(buildLoopLink({ id: "l4", from: "tm", to: "id", order: "a6" })),
    // not drawn: a second the same way, one to a variable not there
    rec(buildLoopLink({ id: "l5", from: "rd", to: "id", order: "a7", sign: "-" })),
    rec(buildLoopLink({ id: "l6", from: "rd", to: "gone", order: "a8" })),
    // not a loop diagram's
    { id: "x", kind: "sticky", text: "x", data: {}, spaceId: "s", version: 1, updatedAt: 0, deleted: false } as unknown as ElementRecord,
  ];
}

describe("describeLoopDiagram", () => {
  it("lists the variables and links drawn in the order made, and the loops found with their names", () => {
    const r = describeLoopDiagram(records());
    expect(r.chart).toEqual({ id: "chart", version: 5 });
    expect(r.variables.map((v) => v.id)).toEqual(["rd", "id", "tm"]);
    expect(r.variables[0]).toEqual({ id: "rd", version: 2, text: "閱讀量", color: "green" });
    expect(r.variables[1]).toEqual({ id: "id", version: 1, text: "想法，見 [[art|文章]]", mentions: ["art"] });
    expect(r.variables[2]!.truncated).toBe(true);
    expect(r.variables[2]!.text).toBe(`${"長".repeat(PREVIEW)}…`);
    expect(r.links).toEqual([
      { id: "l1", version: 1, from: "rd", to: "id", sign: "+" },
      { id: "l2", version: 3, from: "id", to: "rd", sign: "+", delay: true },
      { id: "l3", version: 1, from: "id", to: "tm", sign: "-" },
      { id: "l4", version: 1, from: "tm", to: "id", sign: "+" },
    ]);
    expect(r.loops).toEqual([
      { label: "R1", kind: "R", name: "成長引擎", hidden: true, variables: ["rd", "id"], links: ["l1", "l2"] },
      { label: "B1", kind: "B", variables: ["id", "tm"], links: ["l3", "l4"] },
    ]);
    expect(r.more).toBeUndefined();
    expect(r.omitted).toBeUndefined();
  });

  it("gives all the words with full", () => {
    const r = describeLoopDiagram(records(), { full: true });
    expect(r.variables[2]!.text).toBe("長".repeat(PREVIEW + 5));
    expect(r.variables[2]!.truncated).toBeUndefined();
  });

  it("lists at most max variables and the links any of them is on, the rest counted; the loops all listed", () => {
    const r = describeLoopDiagram(records(), { max: 1 });
    expect(r.variables.map((v) => v.id)).toEqual(["rd"]);
    expect(r.links.map((l) => l.id)).toEqual(["l1", "l2"]);
    expect(r.omitted).toEqual({ variables: 2, links: 2 });
    expect(r.loops).toHaveLength(2);
  });

  it("reads an empty diagram, and old data without a chart", () => {
    expect(describeLoopDiagram([rec(buildLoopChart({ id: "c" }))])).toEqual({ chart: { id: "c", version: 1 }, variables: [], links: [], loops: [] });
    expect(describeLoopDiagram([]).chart).toBeNull();
  });
});
