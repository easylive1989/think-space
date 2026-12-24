import { describe, expect, it } from "vitest";
import {
  buildLoopChart, buildLoopLink, buildLoopNode, findLoopLink, isLoopItem, loopChartData, loopDiagramOf, loopItemsOf, loopLinkData, loopName,
  loopNodeData, LOOP_NOTES_MAX,
} from "../src/loop-diagram";
import { fitsKind } from "../src/elements";

describe("a loop diagram's elements", () => {
  it("takes a variable's, a link's and the chart's data as they must be, nothing more", () => {
    expect(loopNodeData({ type: "loop", order: "a0" })).toBeTruthy();
    expect(loopNodeData({ type: "loop", order: "a0", color: "yellow" })).toBeTruthy();
    expect(loopNodeData({ type: "loop", order: "a0", color: "red" })).toBeUndefined();
    expect(loopNodeData({ type: "loop", order: "a0", shape: "step" })).toBeUndefined();
    expect(loopNodeData({ type: "flow", order: "a0" })).toBeUndefined();
    expect(loopLinkData({ type: "loop", from: "a", to: "b", order: "a1", sign: "+" })).toBeTruthy();
    expect(loopLinkData({ type: "loop", from: "a", to: "b", order: "a1", sign: "-", delay: true })).toBeTruthy();
    expect(loopLinkData({ type: "loop", from: "a", to: "b", order: "a1", sign: "-", delay: false })).toBeUndefined();
    expect(loopLinkData({ type: "loop", from: "a", to: "b", order: "a1" })).toBeUndefined();
    expect(loopLinkData({ type: "loop", from: "a", to: "b", order: "a1", sign: "?" })).toBeUndefined();
    expect(loopLinkData({ type: "loop", from: "a", to: "a", order: "a1", sign: "+" })).toBeUndefined();
    expect(loopChartData({ type: "loop" })).toBeTruthy();
    expect(loopChartData({ type: "loop", loops: { "l1 l2": { name: "成長引擎" }, l3: { hidden: true } } })).toBeTruthy();
    expect(loopChartData({ type: "loop", loops: { l1: {} } })).toBeUndefined();
    expect(loopChartData({ type: "loop", loops: { l1: { name: "" } } })).toBeUndefined();
    expect(loopChartData({ type: "loop", loops: { l1: { name: "兩\n行" } } })).toBeUndefined();
    expect(loopChartData({ type: "loop", loops: { l1: { name: "x".repeat(61) } } })).toBeUndefined();
    expect(loopChartData({ type: "loop", loops: { l1: { hidden: false } } })).toBeUndefined();
    expect(loopChartData({ type: "loop", loops: { "bad id!": { hidden: true } } })).toBeUndefined();
    expect(loopChartData({ type: "loop", loops: Object.fromEntries(Array.from({ length: LOOP_NOTES_MAX + 1 }, (_, i) => [`l${i}`, { hidden: true }])) })).toBeUndefined();
    expect(loopChartData({ type: "loop", direction: "lr" })).toBeUndefined();
    expect(isLoopItem(buildLoopNode({ text: "x", order: "a0" }))).toBe(true);
    expect(isLoopItem({ kind: "sticky", data: { type: "loop", order: "a0" } })).toBe(false);
    expect(fitsKind("node", { type: "loop", order: "a0" })).toBe(true);
    expect(fitsKind("link", { type: "loop", from: "a", to: "b", order: "a1", sign: "+" })).toBe(true);
    expect(fitsKind("chart", { type: "loop" })).toBe(true);
  });

  it("builds them", () => {
    expect(buildLoopNode({ id: "v", text: "閱讀量", order: "a0", color: "green" })).toEqual({ id: "v", kind: "node", text: "閱讀量", data: { type: "loop", order: "a0", color: "green" } });
    expect(buildLoopLink({ id: "l", from: "a", to: "b", order: "a1" })).toEqual({ id: "l", kind: "link", text: "", data: { type: "loop", from: "a", to: "b", order: "a1", sign: "+" } });
    expect(buildLoopLink({ id: "l", from: "a", to: "b", order: "a1", sign: "-", delay: true }).data).toMatchObject({ sign: "-", delay: true });
    expect(buildLoopChart({ id: "c" })).toEqual({ id: "c", kind: "chart", text: "", data: { type: "loop" } });
    expect(loopName("  成長\n 引擎 ")).toBe("成長 引擎");
  });

  it("draws the links whose ends are there, one each way between two variables", () => {
    const items = [
      buildLoopNode({ id: "b", text: "B", order: "a1" }),
      buildLoopNode({ id: "a", text: "A", order: "a0" }),
      buildLoopLink({ id: "ab", from: "a", to: "b", order: "a2" }),
      buildLoopLink({ id: "ba", from: "b", to: "a", order: "a3", sign: "-" }),
      buildLoopLink({ id: "ab2", from: "a", to: "b", order: "a4" }),
      buildLoopLink({ id: "ax", from: "a", to: "gone", order: "a5" }),
      buildLoopChart({ id: "c" }),
      { id: "f", kind: "node", text: "flow", data: { type: "flow", shape: "step", order: "a6" } },
    ];
    const d = loopDiagramOf(loopItemsOf(items));
    expect(d.nodes.map((n) => n.id)).toEqual(["a", "b"]);
    expect(d.links.map((l) => l.id)).toEqual(["ab", "ba"]);
    expect(d.outOf.get("a")!.map((l) => l.id)).toEqual(["ab"]);
    expect(d.inTo.get("a")!.map((l) => l.id)).toEqual(["ba"]);
    expect(d.chart?.id).toBe("c");
    expect(findLoopLink(d, "b", "a")?.id).toBe("ba");
    expect(findLoopLink(d, "a", "x")).toBeUndefined();
  });
});
