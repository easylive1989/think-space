import { describe, expect, it } from "vitest";
import {
  buildLoopChart, buildLoopLink, buildLoopNode, DraftError, isLoopItem, LOOP_ADD_LINKS_MAX, LOOP_KEY_MAX, LOOP_NAME_MAX,
  LOOP_NOTES_MAX, LOOP_PASTE_MAX, LOOP_TEXT_MAX, LoopDraft, orderBetween, loopDiagramOf, loopKey, loopsOf, loopWords,
  type ElementRecord, type LoopItem, type SaveBatch,
} from "../src";

const rec = (it: LoopItem, version = 1): ElementRecord => ({ ...it, spaceId: "s", version, updatedAt: 0, deleted: false } as unknown as ElementRecord);
/** 閱讀量 → 想法 → 寫作 → 閱讀量 (all +: R1), 想法 −> 時間 (時間 at version 3) */
function base(): ElementRecord[] {
  return [
    rec(buildLoopChart({ id: "chart" })),
    rec(buildLoopNode({ id: "rd", text: "閱讀量", order: "a0" })),
    rec(buildLoopNode({ id: "id", text: "想法", order: "a1" })),
    rec(buildLoopNode({ id: "wr", text: "寫作", order: "a2" })),
    rec(buildLoopNode({ id: "tm", text: "時間", order: "a3" }), 3),
    rec(buildLoopLink({ id: "l1", from: "rd", to: "id", order: "a4" })),
    rec(buildLoopLink({ id: "l2", from: "id", to: "wr", order: "a5" })),
    rec(buildLoopLink({ id: "l3", from: "wr", to: "rd", order: "a6" })),
    rec(buildLoopLink({ id: "l4", from: "id", to: "tm", order: "a7", sign: "-" })),
  ];
}

/** the diagram once the batch is saved */
function saved(records: ElementRecord[], batch: SaveBatch) {
  const m = new Map<string, LoopItem>(records.map((r) => [r.id, { id: r.id, kind: r.kind, text: r.text, data: r.data } as LoopItem]));
  for (const u of batch.upserts) m.set(u.id, u as LoopItem);
  for (const id of batch.deletes) m.delete(id);
  return loopDiagramOf([...m.values()]);
}
type Saved = ReturnType<typeof saved>;
const wordsOf = (d: Saved, id: string) => loopWords(d.byId.get(id)!.text);
/** the links drawn, as 閱讀量+>想法 (− and 延遲 marked), in the order they were made */
const links = (d: Saved) => d.links.map((l) => `${wordsOf(d, l.data.from)}${l.data.sign}${l.data.delay ? "//" : ""}>${wordsOf(d, l.data.to)}`);
const thrown = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(DraftError);
    return (err as Error).message;
  }
  throw new Error("did not throw");
};

describe("LoopDraft: adding variables and links", () => {
  it("adds variables (no colour unless said) and links (+, not delayed, unless said) by ref or id, each an element the server takes", () => {
    const records = base();
    const d = new LoopDraft(records);
    const made = d.add({
      variables: [{ text: "壓力", ref: "p", color: "pink" }, { text: "睡眠\n品質", ref: "s" }],
      links: [{ from: "tm", to: "p", sign: "-" }, { from: "p", to: "s", sign: "-", delay: true }, { from: "s", to: "id" }],
    });
    expect(made.variables).toHaveLength(2);
    expect(made.links).toHaveLength(3);
    const batch = d.batch();
    expect(batch.atomic).toBe(true);
    expect(batch.deletes).toEqual([]);
    expect(batch.upserts).toHaveLength(5);
    for (const u of batch.upserts) {
      expect(isLoopItem(u)).toBe(true);
      expect(batch.base[u.id]).toBe(0);
    }
    const after = saved(records, batch);
    expect(after.nodes.map((n) => wordsOf(after, n.id))).toEqual(["閱讀量", "想法", "寫作", "時間", "壓力", "睡眠 品質"]);
    expect(after.byId.get(made.variables[0]!)!.data.color).toBe("pink");
    expect(after.byId.get(made.variables[1]!)!.data.color).toBeUndefined();
    expect(links(after)).toEqual(["閱讀量+>想法", "想法+>寫作", "寫作+>閱讀量", "想法->時間", "時間->壓力", "壓力-//>睡眠 品質", "睡眠 品質+>想法"]);
    expect(d.created.map((c) => [c.kind, c.ref])).toEqual([["node", "p"], ["node", "s"], ["link", undefined], ["link", undefined], ["link", undefined]]);
    expect(d.versionOf("p")).toBe(0);
    expect(d.versionOf("tm")).toBe(3);
  });

  it("refuses words as a variable's there already, or added before, mentions read by their names and spaces as one", () => {
    const d = new LoopDraft(base());
    expect(thrown(() => d.add({ variables: [{ text: "  閱讀量 " }] }))).toMatch(/已經有一個「閱讀量」的變數（rd）/);
    expect(thrown(() => d.add({ variables: [{ text: "[[x|想法]]" }] }))).toMatch(/想法.*（id）/);
    expect(thrown(() => d.add({ variables: [{ text: "專注 力" }, { text: "專注\n力" }] }))).toMatch(/已經有一個「專注 力」/);
    expect(d.batch().upserts).toEqual([]);
  });

  it("refuses empty or too long words, a colour not there, a sign not there, a delay not true or false", () => {
    const d = new LoopDraft(base());
    expect(thrown(() => d.add({ variables: [{ text: "  \n " }] }))).toMatch(/不能是空的/);
    expect(thrown(() => d.add({ variables: [{ text: "長".repeat(LOOP_TEXT_MAX + 1) }] }))).toMatch(/最多 1,000 字/);
    expect(thrown(() => d.add({ variables: [{ text: "x", color: "teal" as never }] }))).toMatch(/沒有「teal」這個顏色/);
    expect(thrown(() => d.add({ links: [{ from: "rd", to: "tm", sign: "−" as never }] }))).toMatch(/沒有「−」這種記號/);
    expect(thrown(() => d.add({ links: [{ from: "rd", to: "tm", delay: "yes" as never }] }))).toMatch(/delay 只能是 true 或 false/);
    expect(d.add({ variables: [{ text: "長".repeat(LOOP_TEXT_MAX) }] }).variables).toHaveLength(1);
  });

  it("refuses a link to itself, a second the same way (there, or added before), and one to a link or a variable not there; the other way is fine", () => {
    const d = new LoopDraft(base());
    expect(thrown(() => d.add({ links: [{ from: "rd", to: "rd" }] }))).toMatch(/連到它自己/);
    expect(thrown(() => d.add({ links: [{ from: "rd", to: "id", sign: "-" }] }))).toMatch(/已經有一條「閱讀量」到「想法」的連線（l1）/);
    expect(thrown(() => d.add({ links: [{ from: "tm", to: "rd" }, { from: "tm", to: "rd" }] }))).toMatch(/已經有一條「時間」到「閱讀量」/);
    expect(thrown(() => d.add({ links: [{ from: "l1", to: "rd" }] }))).toMatch(/l1 是連線，不是變數/);
    expect(thrown(() => d.add({ links: [{ from: "chart", to: "rd" }] }))).toMatch(/chart 是系統循環圖的設定，不是變數/);
    expect(thrown(() => d.add({ links: [{ from: "nope", to: "rd" }] }))).toMatch(/沒有 nope/);
    expect(d.batch().upserts).toEqual([]);
    d.add({ links: [{ from: "id", to: "rd", sign: "-" }] });
    expect(links(saved(base(), d.batch()))).toContain("想法->閱讀量");
  });

  it("refuses a ref used twice, and too many at once", () => {
    const d = new LoopDraft(base());
    expect(thrown(() => d.add({ variables: [{ text: "a", ref: "x" }, { text: "b", ref: "x" }] }))).toMatch(/ref「x」用了兩次/);
    const many = Array.from({ length: LOOP_PASTE_MAX + 1 }, (_, i) => ({ text: `v${i}` }));
    expect(thrown(() => d.add({ variables: many }))).toMatch(/一次最多加 500 個變數/);
    const lots = Array.from({ length: LOOP_ADD_LINKS_MAX + 1 }, () => ({ from: "rd", to: "tm" }));
    expect(thrown(() => d.add({ links: lots }))).toMatch(/一次最多加 1,000 條連線/);
  });
});

describe("LoopDraft: pasting Mermaid", () => {
  it("joins variables by their words to the ones there, does not make a link there again, reads signs and delays", () => {
    const records = base();
    const d = new LoopDraft(records);
    const out = d.paste('flowchart LR\n  A[閱讀量] -->|"+"| B[想法]\n  B -->|"−"| C[疲勞]\n  C -->|"− 延遲"| A\n  C --> D[閱讀量]');
    expect(out.matched).toEqual([{ ref: "A", id: "rd" }, { ref: "B", id: "id" }, { ref: "D", id: "rd" }]);
    expect(out.variables).toHaveLength(1);
    expect(d.created.find((c) => c.kind === "node")!.ref).toBe("C");
    const after = saved(records, d.batch());
    expect(links(after)).toEqual(["閱讀量+>想法", "想法+>寫作", "寫作+>閱讀量", "想法->時間", "想法->疲勞", "疲勞-//>閱讀量"]);
    // the refs go on being the variables in the same draft
    d.add({ links: [{ from: "C", to: "tm" }] });
    expect(links(saved(records, d.batch()))).toContain("疲勞+>時間");
  });

  it("takes a variable a line, not linked", () => {
    const records = base();
    const d = new LoopDraft(records);
    const out = d.paste("壓力\n睡眠\n想法");
    expect(out.variables).toHaveLength(2);
    expect(out.matched.map((m) => m.id)).toEqual(["id"]);
    const after = saved(records, d.batch());
    expect(after.nodes).toHaveLength(6);
    expect(after.links).toHaveLength(4);
  });

  it("refuses lines not understood, two the same words linked, nothing in it; and writes nothing", () => {
    const d = new LoopDraft(base());
    expect(thrown(() => d.paste('flowchart LR\n  A[壓力] -->|"很多"| B[睡眠]'))).toMatch(/有 1 行看不懂/);
    expect(thrown(() => d.paste("flowchart LR\n  A[壓力] --> B[壓力]"))).toMatch(/A 和 B 的字一樣/);
    expect(thrown(() => d.paste("   "))).toMatch(/沒有變數/);
    expect(thrown(() => d.paste(`flowchart LR\n  A["${"長".repeat(LOOP_TEXT_MAX + 1)}"]`))).toMatch(/最多 1,000 字（A）/);
    expect(d.batch().upserts).toEqual([]);
    expect(d.created).toEqual([]);
  });
});

describe("LoopDraft: changing", () => {
  it("changes a variable's words and colour (null: none), with the version it was read at", () => {
    const records = [...base(), rec(buildLoopNode({ id: "cl", text: "專注", order: "a8", color: "blue" }), 2)];
    const d = new LoopDraft(records);
    d.update("tm", 7, { text: "可用時間", color: "yellow" });
    d.update("cl", 2, { color: null });
    const batch = d.batch();
    expect(batch.base).toEqual({ tm: 7, cl: 2 });
    const after = saved(records, batch);
    expect(wordsOf(after, "tm")).toBe("可用時間");
    expect(after.byId.get("tm")!.data.color).toBe("yellow");
    expect(after.byId.get("cl")!.data.color).toBeUndefined();
    expect(thrown(() => d.update("tm", 7, { text: "閱讀量" }))).toMatch(/已經有一個「閱讀量」的變數（rd）/);
    // the same words as its own are fine
    d.update("rd", 1, { text: "閱讀量 " });
  });

  it("changes a link's sign and delay, turns it round, moves its ends; its place kept", () => {
    const records = base();
    const d = new LoopDraft(records);
    d.update("l4", 1, { sign: "+", delay: true });
    d.update("l2", 1, { reverse: true });
    d.update("l3", 1, { from: "tm", to: "rd", sign: "-" });
    const after = saved(records, d.batch());
    expect(links(after)).toEqual(["閱讀量+>想法", "寫作+>想法", "時間->閱讀量", "想法+//>時間"]);
    expect(after.linkById.get("l3")!.data.order).toBe("a6");
    d.update("l4", 1, { delay: false });
    expect(links(saved(records, d.batch()))).toContain("想法+>時間");
  });

  it("refuses a link turned or moved onto one there, to itself, reverse with from or to, and fields the element has not", () => {
    const records = [...base(), rec(buildLoopLink({ id: "l5", from: "id", to: "rd", order: "a8" }))];
    const d = new LoopDraft(records);
    expect(thrown(() => d.update("l1", 1, { reverse: true }))).toMatch(/已經有一條「想法」到「閱讀量」的連線（l5）/);
    expect(thrown(() => d.update("l1", 1, { to: "rd" }))).toMatch(/連到它自己/);
    expect(thrown(() => d.update("l1", 1, { from: "id", to: "tm" }))).toMatch(/已經有一條「想法」到「時間」的連線（l4）/);
    expect(thrown(() => d.update("l1", 1, { reverse: true, to: "tm" }))).toMatch(/reverse 和 from、to 不能一起給/);
    expect(thrown(() => d.update("l1", 1, { text: "x" }))).toMatch(/l1 是連線，沒有 text（可以改的是 sign、delay、reverse、from、to）/);
    expect(thrown(() => d.update("rd", 1, { sign: "-" }))).toMatch(/rd 是變數，沒有 sign/);
    expect(thrown(() => d.update("chart", 1, { color: "red" }))).toMatch(/chart 是系統循環圖的設定，沒有 color/);
    expect(d.batch().upserts).toEqual([]);
  });

  it("names a loop and hides its mark, the loop named by its links in any order; and drops the names of loops not there", () => {
    const stale = buildLoopChart({ id: "chart", loops: { "gone1 gone2": { name: "舊的" } } });
    const records = [rec(stale, 4), ...base().slice(1)];
    const d = new LoopDraft(records);
    d.update("chart", 4, { loops: [{ links: ["l3", "l1", "l2"], name: "  成長\n引擎 " }] });
    let chart = d.batch().upserts.find((u) => u.id === "chart")!;
    expect(chart.data).toEqual({ type: "loop", loops: { [loopKey(["l1", "l2", "l3"])]: { name: "成長 引擎" } } });
    expect(d.batch().base.chart).toBe(4);
    d.update("chart", 4, { loops: [{ links: ["l1", "l2", "l3"], hidden: true }] });
    chart = d.batch().upserts.find((u) => u.id === "chart")!;
    expect(chart.data).toEqual({ type: "loop", loops: { [loopKey(["l1", "l2", "l3"])]: { name: "成長 引擎", hidden: true } } });
    d.update("chart", 4, { loops: [{ links: ["l1", "l2", "l3"], name: null, hidden: false }] });
    chart = d.batch().upserts.find((u) => u.id === "chart")!;
    expect(chart.data).toEqual({ type: "loop" });
  });

  it("names a loop added in the same draft", () => {
    const records = base();
    const d = new LoopDraft(records);
    const made = d.add({ variables: [{ text: "疲勞", ref: "f" }], links: [{ from: "wr", to: "f" }, { from: "f", to: "wr", sign: "-" }] });
    const after = saved(records, d.batch());
    const found = loopsOf(after).loops.find((l) => l.kind === "B")!;
    expect([...found.links].sort()).toEqual([...made.links].sort());
    d.update("chart", 1, { loops: [{ links: made.links, name: "疲勞" }] });
    expect(d.batch().upserts.find((u) => u.id === "chart")!.data).toEqual({ type: "loop", loops: { [loopKey(made.links)]: { name: "疲勞" } } });
  });

  it("refuses links that are not one loop, a name too long, a note with neither name nor hidden", () => {
    const d = new LoopDraft(base());
    expect(thrown(() => d.update("chart", 1, { loops: [{ links: ["l1", "l2"], name: "x" }] }))).toMatch(/l1、l2 不是一個迴路/);
    expect(thrown(() => d.update("chart", 1, { loops: [{ links: ["l1", "l2", "l3", "l4"], name: "x" }] }))).toMatch(/不是一個迴路/);
    expect(thrown(() => d.update("chart", 1, { loops: [{ links: [], name: "x" }] }))).toMatch(/要給 links/);
    expect(thrown(() => d.update("chart", 1, { loops: [{ links: ["l1", "l2", "l3"], name: "長".repeat(LOOP_NAME_MAX + 1) }] }))).toMatch(/最多 60 字/);
    expect(thrown(() => d.update("chart", 1, { loops: [{ links: ["l1", "l2", "l3"] }] }))).toMatch(/要給 name 或 hidden/);
    expect(d.batch().upserts).toEqual([]);
  });

  it("names a loop made by a link changed earlier in the same draft", () => {
    const records = base();
    const d = new LoopDraft(records);
    d.update("chart", 1, { loops: [{ links: ["l1", "l2", "l3"], name: "成長" }] });
    // 想法 −> 時間 moved to 寫作 −> 想法: a loop 想法 → 寫作 → 想法 there was not
    d.update("l4", 1, { from: "wr", to: "id" });
    d.update("chart", 1, { loops: [{ links: ["l4", "l2"], name: "來回" }] });
    expect(d.batch().upserts.find((u) => u.id === "chart")!.data).toEqual({
      type: "loop", loops: { [loopKey(["l1", "l2", "l3"])]: { name: "成長" }, [loopKey(["l2", "l4"])]: { name: "來回" } },
    });
  });

  it("refuses to name a loop along too many links to keep its name, or one more than the names kept", () => {
    // a ring of 100 variables whose link ids make a key longer than LOOP_KEY_MAX
    let last: string | null = null;
    const order = () => (last = orderBetween(last, null));
    const ring: ElementRecord[] = [rec(buildLoopChart({ id: "chart" }))];
    const linkIds: string[] = [];
    for (let i = 0; i < 100; i++) ring.push(rec(buildLoopNode({ id: `n${i}`, text: `v${i}`, order: order() })));
    for (let i = 0; i < 100; i++) {
      const id = `ringlink${"x".repeat(14)}${String(i).padStart(3, "0")}`;
      linkIds.push(id);
      ring.push(rec(buildLoopLink({ id, from: `n${i}`, to: `n${(i + 1) % 100}`, order: order() })));
    }
    expect(loopKey(linkIds).length).toBeGreaterThan(LOOP_KEY_MAX);
    expect(thrown(() => new LoopDraft(ring).update("chart", 1, { loops: [{ links: linkIds, name: "大圈" }] }))).toMatch(/太多連線/);

    // every two of six variables linked both ways: more loops than are found, so every name kept is kept
    const names: Record<string, { name: string }> = {};
    for (let i = 0; i < LOOP_NOTES_MAX; i++) names[`kept${i} other${i}`] = { name: `n${i}` };
    const full: ElementRecord[] = [rec({ ...buildLoopChart({ id: "chart" }), data: { type: "loop", loops: names } } as LoopItem)];
    for (let i = 0; i < 6; i++) full.push(rec(buildLoopNode({ id: `v${i}`, text: `v${i}`, order: order() })));
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
      if (i !== j) full.push(rec(buildLoopLink({ id: `e${i}${j}`, from: `v${i}`, to: `v${j}`, order: order() })));
    }
    const d = new LoopDraft(full);
    const found = loopsOf(d.diagram());
    expect(found.more).toBe(true);
    expect(thrown(() => d.update("chart", 1, { loops: [{ links: found.loops[0]!.links, name: "多一個" }] }))).toMatch(new RegExp(`最多 ${LOOP_NOTES_MAX} 個`));
    expect(d.batch().upserts).toEqual([]);
  });
});

describe("LoopDraft: deleting", () => {
  it("deletes a variable with every link it is on, and links; never the chart", () => {
    const records = base();
    const d = new LoopDraft(records);
    expect(d.remove(["id"]).sort()).toEqual(["id", "l1", "l2", "l4"]);
    const batch = d.batch();
    expect(batch.deletes.sort()).toEqual(["id", "l1", "l2", "l4"]);
    expect(batch.base).toEqual({ id: 1, l1: 1, l2: 1, l4: 1 });
    expect(links(saved(records, batch))).toEqual(["寫作+>閱讀量"]);
    expect(thrown(() => d.remove(["chart"]))).toMatch(/不能刪/);
    expect(thrown(() => d.remove(["l1"]))).toMatch(/沒有 l1/);
  });

  it("forgets a variable added and deleted in the same draft", () => {
    const d = new LoopDraft(base());
    const made = d.add({ variables: [{ text: "x", ref: "x" }], links: [{ from: "x", to: "rd" }] });
    d.remove(["x"]);
    expect(d.created).toEqual([]);
    expect(d.batch()).toEqual({ upserts: [], deletes: [], base: {}, atomic: true });
    expect(thrown(() => d.add({ links: [{ from: "x", to: "rd" }] }))).toMatch(/沒有 x/);
    expect(made.links).toHaveLength(1);
  });
});
