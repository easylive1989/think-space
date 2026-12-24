import { describe, it, expect } from "vitest";
import { buildLoopLink, buildLoopNode, loopDiagramOf, loopItemsOf, loopKey, loopWords, type LoopItem } from "@think/shared";
import { makeApp } from "./helpers";

type App = ReturnType<typeof makeApp>["app"];
const API_TOKEN = "k".repeat(40);
let rpcId = 0;
async function call(app: App, name: string, args: Record<string, unknown> = {}) {
  const res = await app.request("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${API_TOKEN}`, "x-think-apply": "yes" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } }),
  });
  expect(res.status).toBe(200);
  const body = await res.json();
  const text = body.result.content[0].text as string;
  return { isError: body.result.isError === true, text, value: body.result.isError ? undefined : JSON.parse(text) };
}
const setup = () => makeApp({ apiToken: API_TOKEN });
type Services = ReturnType<typeof setup>["services"];

/** 閱讀量 →+ 想法 →+ 寫作 →+ 閱讀量 (R1, named), and 想法 →− 壓力 (delayed) */
function made(services: Services) {
  const board = services.spaces.create("閱讀", "loops");
  const chart = services.canvas.open("owner", board.id)!.elements.find((e) => e.kind === "chart")!;
  const [read, idea, write, stress] = ["閱讀量", "想法 [[x1|筆記]]", "寫作", "壓力"].map((text, i) => buildLoopNode({ text, order: `a${i}` }));
  const links = [
    buildLoopLink({ from: read!.id, to: idea!.id, order: "a4" }),
    buildLoopLink({ from: idea!.id, to: write!.id, order: "a5" }),
    buildLoopLink({ from: write!.id, to: read!.id, order: "a6" }),
    buildLoopLink({ from: idea!.id, to: stress!.id, order: "a7", sign: "-", delay: true }),
  ];
  const key = links.slice(0, 3).map((l) => l.id).sort().join(" ");
  const named = { ...chart, data: { type: "loop", loops: { [key]: { name: "成長引擎" } } } };
  services.canvas.save(board.id, { upserts: [read!, idea!, write!, stress!, ...links, named], deletes: [] });
  return { id: board.id, chart: chart.id, nodes: [read!, idea!, write!, stress!].map((n) => n.id), links: links.map((l) => l.id) };
}
const live = (services: Services, id: string) => services.canvas.open("owner", id)!.elements;
const diagramOf = (services: Services, id: string) => loopDiagramOf(loopItemsOf(live(services, id)) as LoopItem[]);
/** the links drawn on the server, as 閱讀量+>想法 (−, 延遲 as //) */
function links(services: Services, id: string) {
  const d = diagramOf(services, id);
  const w = (n: string) => loopWords(d.byId.get(n)!.text);
  return d.links.map((l) => `${w(l.data.from)}${l.data.sign}${l.data.delay ? "//" : ""}>${w(l.data.to)}`);
}
const versionOf = (services: Services, space: string, id: string) => live(services, space).find((e) => e.id === id)!.version;

describe("/mcp: causal loop diagrams", () => {
  it("makes one, empty but for its chart", async () => {
    const { app } = setup();
    const made = (await call(app, "create_space", { name: "成長", kind: "loops" })).value;
    expect(made).toMatchObject({ name: "成長", kind: "loops" });
    const read = (await call(app, "read_space", { space: made.id })).value;
    expect(read).toMatchObject({ space: { id: made.id, kind: "loops" }, variables: [], links: [], loops: [] });
    expect(read.chart).toEqual({ id: expect.any(String), version: 1 });
  });

  it("reads its variables, links and the loops found in them", async () => {
    const { app, services } = setup();
    const c = made(services);
    const read = (await call(app, "read_space", { space: c.id })).value;
    expect(read.space).toMatchObject({ id: c.id, kind: "loops" });
    expect(read.elements).toBeUndefined();
    expect(read.chart).toEqual({ id: c.chart, version: 2 });
    expect(read.variables.map((v: any) => v.text)).toEqual(["閱讀量", "想法 [[x1|筆記]]", "寫作", "壓力"]);
    expect(read.variables[1]).toEqual({ id: c.nodes[1], version: 1, text: "想法 [[x1|筆記]]", mentions: ["x1"] });
    expect(read.links[3]).toEqual({ id: c.links[3], version: 1, from: c.nodes[1], to: c.nodes[3], sign: "-", delay: true });
    expect(read.links[0]).toEqual({ id: c.links[0], version: 1, from: c.nodes[0], to: c.nodes[1], sign: "+" });
    expect(read.loops).toEqual([
      { label: "R1", kind: "R", name: "成長引擎", variables: [c.nodes[0], c.nodes[1], c.nodes[2]], links: [c.links[0], c.links[1], c.links[2]] },
    ]);
  });

  it("adds variables and links one by one, answering their ids and the loops", async () => {
    const { app, services } = setup();
    const c = made(services);
    const r = await call(app, "add_to_loopdiagram", {
      space: c.id,
      variables: [{ text: "疲勞", ref: "f", color: "pink" }],
      links: [{ from: c.nodes[2], to: "f" }, { from: "f", to: c.nodes[2], sign: "-", delay: true }],
    });
    expect(r.isError, r.text).toBe(false);
    const f = r.value.created[0];
    expect(f).toEqual({ id: expect.any(String), kind: "variable", ref: "f", text: "疲勞", version: 1 });
    expect(r.value.created[1]).toEqual({ id: expect.any(String), kind: "link", from: c.nodes[2], to: f.id, sign: "+", version: 1 });
    expect(r.value.created[2]).toMatchObject({ kind: "link", from: f.id, to: c.nodes[2], sign: "-", delay: true });
    expect(r.value.loops.map((l: any) => `${l.label}${l.name ? ` ${l.name}` : ""}`)).toEqual(["B1", "R1 成長引擎"]);
    expect(r.value.url).toContain(`/s/${c.id}`);
    expect(links(services, c.id)).toEqual(["閱讀量+>想法 筆記", "想法 筆記+>寫作", "寫作+>閱讀量", "想法 筆記-//>壓力", "寫作+>疲勞", "疲勞-//>寫作"]);
    expect(diagramOf(services, c.id).byId.get(f.id)!.data.color).toBe("pink");
  });

  it("adds Mermaid, joining variables by their words to the ones there", async () => {
    const { app, services } = setup();
    const c = made(services);
    const r = await call(app, "add_to_loopdiagram", { space: c.id, mermaid: 'flowchart LR\n  A[壓力] -->|"−"| B[睡眠]\n  B -->|"−"| A\n  B --> C[寫作]' });
    expect(r.isError, r.text).toBe(false);
    expect(r.value.created.map((x: any) => [x.kind, x.ref ?? x.sign])).toEqual([["variable", "B"], ["link", "-"], ["link", "-"], ["link", "+"]]);
    expect(r.value.matched).toEqual([{ ref: "A", id: c.nodes[3], version: 1 }, { ref: "C", id: c.nodes[2], version: 1 }]);
    expect(links(services, c.id)).toContain("睡眠+>寫作");
    // 壓力 ⇄ 睡眠, and 睡眠 → 寫作 → 閱讀量 → 想法 → 壓力 → 睡眠 (two −: R) with the one there
    expect(r.value.loops.map((l: any) => [l.label, l.variables.length])).toEqual([["R1", 2], ["R2", 3], ["R3", 5]]);
  });

  it("refuses words as a variable's there, a second link the same way, both ways of adding at once, and writes nothing", async () => {
    const { app, services } = setup();
    const c = made(services);
    const before = live(services, c.id);
    for (const [args, says] of [
      [{ variables: [{ text: "閱讀量" }] }, /已經有一個「閱讀量」的變數/],
      [{ links: [{ from: c.nodes[0], to: c.nodes[1], sign: "-" }] }, /已經有一條「閱讀量」到「想法 筆記」的連線/],
      [{ mermaid: "flowchart LR\n A --> B", variables: [{ text: "x" }] }, /只能用一種/],
      [{}, /沒有要加的/],
      [{ mermaid: 'flowchart LR\n  A[x] -->|"很多"| B[y]' }, /有 1 行看不懂/],
    ] as [Record<string, unknown>, RegExp][]) {
      const r = await call(app, "add_to_loopdiagram", { space: c.id, ...args });
      expect(r.isError, JSON.stringify(args)).toBe(true);
      expect(r.text).toMatch(says);
    }
    expect(live(services, c.id)).toEqual(before);
  });

  it("changes variables, links and loop names, with the versions read", async () => {
    const { app, services } = setup();
    const c = made(services);
    const r = await call(app, "update_loopdiagram", {
      space: c.id,
      changes: [
        { id: c.chart, version: 2, loops: [{ links: [c.links[2], c.links[0], c.links[1]], name: null }] },
        { id: c.nodes[3], version: 1, text: "焦慮", color: "yellow" },
        { id: c.links[3], version: 1, sign: "+", delay: false },
        { id: c.links[2], version: 1, from: c.nodes[3], to: c.nodes[0] },
      ],
    });
    expect(r.isError, r.text).toBe(false);
    expect(r.value.updated.map((u: any) => u.version)).toEqual([3, 2, 2, 2]);
    expect(links(services, c.id)).toEqual(["閱讀量+>想法 筆記", "想法 筆記+>寫作", "焦慮+>閱讀量", "想法 筆記+>焦慮"]);
    // the loop its name was taken from is gone (a link of it moved): a new one goes round 焦慮
    expect(r.value.loops.map((l: any) => [l.label, l.variables.length])).toEqual([["R1", 3]]);
    const chart = live(services, c.id).find((e) => e.kind === "chart")!;
    expect(chart.data).toEqual({ type: "loop" });

    const named = await call(app, "update_loopdiagram", {
      space: c.id, changes: [{ id: c.chart, version: 3, loops: [{ links: r.value.loops[0].links, name: "焦慮迴圈", hidden: true }] }],
    });
    expect(named.isError, named.text).toBe(false);
    expect(named.value.loops[0]).toMatchObject({ label: "R1", name: "焦慮迴圈", hidden: true });
    expect(live(services, c.id).find((e) => e.kind === "chart")!.data).toEqual({ type: "loop", loops: { [loopKey(r.value.loops[0].links)]: { name: "焦慮迴圈", hidden: true } } });
  });

  it("refuses a change on what changed since it was read, links that are not a loop, a field the element has not, and writes nothing", async () => {
    const { app, services } = setup();
    const c = made(services);
    const before = live(services, c.id);
    for (const [changes, says] of [
      [[{ id: c.nodes[0], version: 1, text: "書" }, { id: c.nodes[1], version: 9, text: "點子" }], /被改過/],
      [[{ id: c.chart, version: 2, loops: [{ links: [c.links[0], c.links[3]], name: "x" }] }], /不是一個迴路/],
      [[{ id: c.links[0], version: 1, text: "x" }], /是連線，沒有 text/],
      [[{ id: c.links[0], version: 1, reverse: true, to: c.nodes[3] }], /reverse 和 from、to 不能一起給/],
      [[{ id: c.nodes[0], version: 1 }], /沒有要改的/],
    ] as [unknown[], RegExp][]) {
      const r = await call(app, "update_loopdiagram", { space: c.id, changes });
      expect(r.isError, JSON.stringify(changes)).toBe(true);
      expect(r.text).toMatch(says);
    }
    expect(live(services, c.id)).toEqual(before);
    expect(versionOf(services, c.id, c.nodes[0]!)).toBe(1);
  });

  it("is not changed by another board's tools, and its tools change no other board", async () => {
    const { app, services } = setup();
    const c = made(services);
    const before = live(services, c.id);
    for (const [name, args] of [
      ["add_to_space", { space: c.id, items: [{ type: "sticky", text: "x" }] }],
      ["update_card", { space: c.id, id: c.nodes[0], version: 1, text: "x" }],
      ["add_to_mindmap", { space: c.id, parent: c.nodes[0], nodes: [{ text: "x" }] }],
      ["update_mindmap", { space: c.id, changes: [{ id: c.nodes[0], version: 1, text: "x" }] }],
    ] as [string, Record<string, unknown>][]) {
      const r = await call(app, name, args);
      expect(r.isError, name).toBe(true);
      expect(r.text, name).toContain("add_to_loopdiagram");
    }
    expect(live(services, c.id)).toEqual(before);

    const free = services.spaces.create("自由");
    const map = services.spaces.create("心智圖", "mindmap");
    for (const [space, says] of [[free.id, "add_to_space"], [map.id, "add_to_mindmap"]]) {
      const add = await call(app, "add_to_loopdiagram", { space, variables: [{ text: "x" }] });
      expect(add.isError).toBe(true);
      expect(add.text).toContain(says);
      const change = await call(app, "update_loopdiagram", { space, changes: [{ id: "x", version: 1, text: "y" }] });
      expect(change.isError).toBe(true);
      expect(change.text).toContain(says);
    }
  });
});
