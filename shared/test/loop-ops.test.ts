import { describe, expect, it } from "vitest";
import { buildLoopChart, buildLoopLink, buildLoopNode, LOOP_KEY_MAX, loopDiagramOf, type LoopItem } from "../src/loop-diagram";
import {
  addNextVariable, addVariable, connectVariables, invertLoop, loopOrdersAfter, loopWords, pasteLoops, relinkLoop,
  removeLoopItems, reverseLoopLinks, setLoopColor, setLoopDelay, setLoopNote, setLoopSign, setLoopText, type LoopChange,
} from "../src/loop-ops";

const items = (): LoopItem[] => [
  buildLoopChart({ id: "c" }),
  buildLoopNode({ id: "a", text: "閱讀量", order: "a0" }),
  buildLoopNode({ id: "b", text: "想法", order: "a1" }),
  buildLoopNode({ id: "x", text: "寫作 [[art1|那篇]]", order: "a2" }),
  buildLoopLink({ id: "ab", from: "a", to: "b", order: "a3" }),
  buildLoopLink({ id: "bx", from: "b", to: "x", order: "a4", sign: "-", delay: true }),
];
const diagram = (list: LoopItem[] = items()) => loopDiagramOf(list);
/** the items after the changes */
function apply(list: LoopItem[], changes: readonly LoopChange[]): LoopItem[] {
  const by = new Map(list.map((it) => [it.id, it]));
  for (const c of changes) {
    if (c.after) by.set(c.id, c.after);
    else by.delete(c.id);
  }
  return [...by.values()];
}

describe("loop diagram actions", () => {
  it("adds a variable after every one there, its words cut to the longest", () => {
    const d = diagram();
    const [c] = addVariable(d, "n", { text: "字".repeat(1200) });
    expect(c!.before).toBeNull();
    expect(c!.after).toMatchObject({ id: "n", kind: "node", data: { type: "loop" } });
    expect(c!.after!.text).toHaveLength(1000);
    expect((c!.after!.data as { order: string }).order > "a4").toBe(true);
    expect(loopOrdersAfter(d, 2)).toHaveLength(2);
  });

  it("adds the next variable with a + link to it, nothing from one not there", () => {
    const changes = addNextVariable(diagram(), "b", "n", "bn");
    expect(changes.map((c) => c.after)).toMatchObject([
      { id: "n", kind: "node", text: "" },
      { id: "bn", kind: "link", data: { from: "b", to: "n", sign: "+" } },
    ]);
    const [node, link] = changes.map((c) => c.after!.data as { order: string });
    expect(node!.order < link!.order).toBe(true);
    expect(addNextVariable(diagram(), "nope", "n", "l")).toEqual([]);
  });

  it("connects two variables: never to itself, not one there already, the other way is fine", () => {
    const d = diagram();
    expect(connectVariables(d, "x", "a", "xa", "-")[0]!.after).toMatchObject({ data: { from: "x", to: "a", sign: "-" } });
    expect(connectVariables(d, "a", "a", "aa")).toEqual([]);
    expect(connectVariables(d, "a", "b", "ab2")).toEqual([]);
    expect(connectVariables(d, "b", "a", "ba")).toHaveLength(1);
    expect(connectVariables(d, "a", "gone", "l")).toEqual([]);
  });

  it("removes variables with every link they are on, links alone, never the chart", () => {
    const d = diagram();
    expect(removeLoopItems(d, ["b"]).map((c) => c.id).sort()).toEqual(["ab", "b", "bx"]);
    expect(removeLoopItems(d, ["ab"]).map((c) => c.id)).toEqual(["ab"]);
    expect(removeLoopItems(d, ["c"])).toEqual([]);
    expect(removeLoopItems(d, ["b"]).every((c) => c.after === null)).toBe(true);
  });

  it("removes a second link between the same two variables (two tabs linking them at once) with the one drawn", () => {
    const list = [...items(), buildLoopLink({ id: "ab2", from: "a", to: "b", order: "a9", sign: "-" })];
    const d = diagram(list);
    expect(d.links.map((l) => l.id)).toEqual(["ab", "bx"]);
    expect(removeLoopItems(d, ["ab"]).map((c) => c.id).sort()).toEqual(["ab", "ab2"]);
    expect(removeLoopItems(d, ["a"]).map((c) => c.id).sort()).toEqual(["a", "ab", "ab2"]);
  });

  it("reverses links, keeping their sign and delay; one whose other way is there stays", () => {
    const list = [...items(), buildLoopLink({ id: "ba", from: "b", to: "a", order: "a5" })];
    const d = diagram(list);
    expect(reverseLoopLinks(d, ["ab"])).toEqual([]);
    const [c] = reverseLoopLinks(d, ["bx"]);
    expect(c!.after).toMatchObject({ data: { from: "x", to: "b", sign: "-", delay: true } });
    // two the same way round in one go: the first turns, the second (now its way back) stays
    const both = diagram([...items(), buildLoopLink({ id: "xb", from: "a", to: "x", order: "a6" })]);
    expect(reverseLoopLinks(both, ["ab", "bx"]).map((c) => c.id)).toEqual(["ab", "bx"]);
  });

  it("moves a link's ends, never onto itself or onto a link there", () => {
    const d = diagram();
    expect(relinkLoop(d, "ab", "a", "x")[0]!.after).toMatchObject({ data: { from: "a", to: "x", sign: "+" } });
    expect(relinkLoop(d, "ab", "a", "a")).toEqual([]);
    expect(relinkLoop(d, "ab", "b", "x")).toEqual([]);
    expect(relinkLoop(d, "ab", "a", "b")).toEqual([]);
  });

  it("sets words, color, sign and delay only where they change", () => {
    const d = diagram();
    expect(setLoopText(d, "a", "閱讀量")).toEqual([]);
    expect(setLoopText(d, "a", "讀")[0]!.after!.text).toBe("讀");
    expect(setLoopColor(d, ["a", "b", "ab"], "blue").map((c) => c.id)).toEqual(["a", "b"]);
    const colored = diagram(apply(items(), setLoopColor(d, ["a"], "blue")));
    expect(setLoopColor(colored, ["a"], undefined)[0]!.after!.data).toEqual({ type: "loop", order: "a0" });
    expect(setLoopSign(d, ["ab", "bx", "a"], "-").map((c) => c.id)).toEqual(["ab"]);
    const delayed = setLoopDelay(d, ["ab", "bx"], true);
    expect(delayed.map((c) => c.id)).toEqual(["ab"]);
    expect(setLoopDelay(d, ["bx"], false)[0]!.after!.data).not.toHaveProperty("delay");
  });

  it("names a loop and hides its mark on the chart, dropping the notes of loops no longer there", () => {
    const withChart = (chart: LoopItem) => diagram([...items().filter((it) => it.id !== "c"), chart]);
    const d = withChart(buildLoopChart({ id: "c", loops: { "old gone": { name: "舊的" }, "ab bx": { hidden: true } } }));
    const live = new Set(["ab bx", "ab ba"]);
    const [c] = setLoopNote(d, "ab bx", { name: "  成長\n引擎 " }, live, "c2");
    expect(c!.after!.data).toEqual({ type: "loop", loops: { "ab bx": { name: "成長 引擎", hidden: true } } });
    const [c2] = setLoopNote(withChart(c!.after!), "ab bx", { hidden: false }, live, "c2");
    expect(c2!.after!.data).toEqual({ type: "loop", loops: { "ab bx": { name: "成長 引擎" } } });
    const [c3] = setLoopNote(withChart(c2!.after!), "ab bx", { name: " " }, live, "c2");
    expect(c3!.after!.data).toEqual({ type: "loop" });
    expect(setLoopNote(withChart(c2!.after!), "ab bx", { name: "成長 引擎" }, live, "c2")).toEqual([]);
  });

  it("makes the chart again when it was lost, and nothing when there is nothing to keep", () => {
    const d = diagram(items().filter((it) => it.id !== "c"));
    expect(setLoopNote(d, "ab", { name: "R" }, new Set(["ab"]), "c2")[0]).toMatchObject({ id: "c2", before: null, after: { kind: "chart", data: { loops: { ab: { name: "R" } } } } });
    expect(setLoopNote(d, "ab", { hidden: false }, new Set(["ab"]), "c2")).toEqual([]);
  });

  it("keeps no note for a loop whose key is too long to save (a loop through about 95 links or more)", () => {
    const d = diagram();
    const key = Array.from({ length: 100 }, (_, i) => `link${String(i).padStart(16, "0")}`).join(" ");
    expect(key.length).toBeGreaterThan(LOOP_KEY_MAX);
    expect(setLoopNote(d, key, { name: "太長" }, new Set([key]), "c2")).toEqual([]);
  });

  it("reads a variable's words as a paste would: mentions by name, escapes gone, spaces as one", () => {
    expect(loopWords("寫作 [[art1|那篇]]")).toBe("寫作 那篇");
    expect(loopWords(" a \n b ")).toBe("a b");
    expect(loopWords("[\u200b[x")).toBe("[[x");
  });

  it("pastes variables, joining ones with the same words, and links, none twice nor to itself", () => {
    let n = 0;
    const { changes, nodes, byKey } = pasteLoops(diagram(), {
      nodes: [{ key: "p", text: "閱讀量" }, { key: "q", text: "壓力" }, { key: "r", text: "壓力" }, { key: "s", text: "寫作 那篇" }],
      links: [
        { from: "p", to: "q", sign: "-", delay: true },
        { from: "q", to: "s", sign: "+", delay: false },
        { from: "r", to: "s", sign: "-", delay: false },
        { from: "q", to: "r", sign: "+", delay: false },
        { from: "p", to: "s", sign: "+", delay: false },
      ],
    }, () => `new${n++}`);
    expect(nodes).toEqual(["a", "new0", "x"]);
    // each key is the variable it became: q and r (the same words) one
    expect([...byKey]).toEqual([["p", "a"], ["q", "new0"], ["r", "new0"], ["s", "x"]]);
    expect(changes.map((c) => c.after)).toMatchObject([
      { id: "new0", kind: "node", text: "壓力" },
      { kind: "link", data: { from: "a", to: "new0", sign: "-", delay: true } },
      { kind: "link", data: { from: "new0", to: "x", sign: "+" } },
      { kind: "link", data: { from: "a", to: "x", sign: "+" } },
    ]);
    const orders = changes.map((c) => (c.after!.data as { order: string }).order);
    expect([...orders].sort()).toEqual(orders);
    expect(orders[0]! > "a4").toBe(true);
  });

  it("takes changes back", () => {
    const list = items();
    const changes = [...addNextVariable(diagram(list), "b", "n", "bn"), ...setLoopSign(diagram(list), ["ab"], "-")];
    const back = apply(apply(list, changes), invertLoop(changes));
    expect(back.sort((p, q) => (p.id < q.id ? -1 : 1))).toEqual(list.sort((p, q) => (p.id < q.id ? -1 : 1)));
  });
});
