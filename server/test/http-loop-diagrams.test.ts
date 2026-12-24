import { describe, it, expect } from "vitest";
import { buildCard, buildLoopChart, buildLoopLink, buildLoopNode, buildMindNode } from "@think/shared";
import { makeApp, login, json } from "./helpers";

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  const made = await ctx.app.request("/api/spaces", { method: "POST", ...json({ name: "閱讀的迴路", kind: "loops" }, cookie) });
  const board = await made.json();
  const opened = await (await ctx.app.request(`/api/spaces/${board.id}/elements`, { headers: { cookie } })).json();
  const chart = opened.elements.find((e: any) => e.kind === "chart");
  return { ...ctx, cookie, board, chart, opened };
}
const put = (app: any, space: string, body: unknown, cookie?: string) =>
  app.request(`/api/spaces/${space}/elements`, { method: "PUT", ...json(body, cookie) });

describe("causal loop diagrams (系統循環圖) API", () => {
  it("makes a loop diagram with its chart and no variable, and tells the owner what it is", async () => {
    const { app, cookie, board, chart, opened } = await setup();
    expect(board).toMatchObject({ name: "閱讀的迴路", kind: "loops" });
    expect(opened.elements).toHaveLength(1);
    expect(chart).toMatchObject({ kind: "chart", text: "", data: { type: "loop" } });
    const seen = await (await app.request(`/api/spaces/${board.id}/elements`, { headers: { cookie } })).json();
    expect(seen.space).toMatchObject({ kind: "loops" });
    expect(seen.elements).toHaveLength(1);
  });

  it("saves variables, links and the loops' notes, and refuses what is not exactly one of them", async () => {
    const { app, cookie, board, chart } = await setup();
    const a = buildLoopNode({ text: "閱讀量\n看 [[x1|這篇]]", order: "a1", color: "yellow" });
    const b = buildLoopNode({ text: "想法", order: "a2" });
    const ab = buildLoopLink({ from: a.id, to: b.id, order: "a3" });
    const ba = buildLoopLink({ from: b.id, to: a.id, order: "a4", sign: "-", delay: true });
    const key = [ab.id, ba.id].sort().join(" ");
    const named = { ...chart, data: { type: "loop", loops: { [key]: { name: "成長引擎", hidden: true } } } };
    const ok = await (await put(app, board.id, {
      upserts: [a, b, ab, ba, named], deletes: [], base: { [a.id]: 0, [b.id]: 0, [ab.id]: 0, [ba.id]: 0, [chart.id]: 1 },
    }, cookie)).json();
    expect(ok.versions).toEqual({ [a.id]: 1, [b.id]: 1, [ab.id]: 1, [ba.id]: 1, [chart.id]: 2 });
    const bad = [
      { ...a, data: { ...a.data, x: 1 } },
      { ...a, data: { ...a.data, order: "" } },
      { ...a, data: { ...a.data, color: "red" } },
      { ...a, text: "字".repeat(1001) },
      { ...ab, data: { ...ab.data, sign: "s" } },
      { ...ab, data: { ...ab.data, sign: undefined } },
      { ...ab, data: { ...ab.data, delay: false } },
      { ...ab, data: { ...ab.data, to: ab.data.from } },
      { ...ab, data: { ...ab.data, shape: "step" } },
      { ...ab, text: "+" },
      { ...chart, text: "字" },
      { ...chart, data: { type: "loop", direction: "lr" } },
      { ...chart, data: { type: "loop", loops: { [key]: {} } } },
      { ...chart, data: { type: "loop", loops: { [key]: { name: "兩\n行" } } } },
      { ...chart, data: { type: "loop", loops: { [key]: { name: "名".repeat(61) } } } },
      { ...chart, data: { type: "loop", loops: { [key]: { hidden: false } } } },
      { ...chart, data: { type: "loop", loops: { "不是 id!": { name: "x" } } } },
      { ...chart, data: { type: "loop", loops: { ["a".repeat(2001)]: { name: "x" } } } },
      { ...chart, data: { type: "loop", loops: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`k${i}`, { hidden: true }])) } },
    ];
    for (const el of bad) {
      const res = await put(app, board.id, { upserts: [el], deletes: [] }, cookie);
      expect(res.status, JSON.stringify(el).slice(0, 160)).toBe(400);
    }
  });

  it("lists what a variable mentions", async () => {
    const { app, cookie, board, services } = await setup();
    const note = services.reading.createArticle({ title: "筆記", body: "x" });
    const v = buildLoopNode({ text: `閱讀量 [[${note.id}|筆記]]`, order: "a1" });
    expect((await put(app, board.id, { upserts: [v], deletes: [] }, cookie)).status).toBe(200);
    const mentioned = await (await app.request(`/api/articles/${note.id}/relations`, { headers: { cookie } })).json();
    expect(JSON.stringify(mentioned)).toContain(v.id);
  });

  it("puts nothing of another board on a loop diagram, nor a loop diagram's on another board", async () => {
    const { app, cookie, board, services } = await setup();
    const free = services.spaces.create("白板");
    const map = services.spaces.create("心智圖", "mindmap");
    const sticky = buildCard({ kind: "sticky", text: "x", x: 0, y: 0, index: "a0" });
    for (const el of [sticky, buildMindNode({ text: "x", parent: "r", order: "a0" })]) {
      const res = await put(app, board.id, { upserts: [el], deletes: [] }, cookie);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "wrong_board_kind" });
    }
    for (const space of [free.id, map.id]) {
      const res = await put(app, space, { upserts: [buildLoopNode({ text: "x", order: "a0" })], deletes: [] }, cookie);
      expect(res.status).toBe(409);
    }
    const placed = await app.request(`/api/spaces/${board.id}/cards`, { method: "POST", ...json({ from: sticky.id }, cookie) });
    expect(placed.status).toBe(409);
    const { highlight } = services.highlights.create({ quote: "一段", source: "紙本" });
    const quoted = await app.request(`/api/spaces/${board.id}/highlights`, { method: "POST", ...json({ highlightId: highlight.id }, cookie) });
    expect(quoted.status).toBe(409);
  });

  it("keeps its one chart", async () => {
    const { app, cookie, board, chart } = await setup();
    const gone = await put(app, board.id, { upserts: [], deletes: [chart.id] }, cookie);
    expect(gone.status).toBe(400);
    expect(await gone.json()).toEqual({ error: "invalid_loop_diagram" });
    const second = await put(app, board.id, { upserts: [buildLoopChart()], deletes: [] }, cookie);
    expect(second.status).toBe(400);
  });

  it("finds a variable, offers it to mention but no link, and names the kind", async () => {
    const { app, cookie, board } = await setup();
    const a = buildLoopNode({ text: "庫存壓力", order: "a1" });
    const b = buildLoopNode({ text: "降價促銷", order: "a2" });
    const l = buildLoopLink({ from: a.id, to: b.id, order: "a3" });
    await put(app, board.id, { upserts: [a, b, l], deletes: [] }, cookie);
    const found = await (await app.request(`/api/search?q=${encodeURIComponent("庫存壓力")}`, { headers: { cookie } })).json();
    expect(found.elements[0].element).toMatchObject({ id: a.id, kind: "node", spaceId: board.id, boardKind: "loops" });
    const offered = await (await app.request(`/api/elements/search?q=${encodeURIComponent("降價")}`, { headers: { cookie } })).json();
    expect(JSON.stringify(offered)).toContain(b.id);
    expect(JSON.stringify(offered)).not.toContain(l.id);
  });

  it("is not written by the CLI (AI 生成 has its own tools: http-agent-loops.test.ts)", async () => {
    const { app, cookie, board } = await setup();
    const cli = await put(app, board.id, { upserts: [buildCard({ kind: "sticky", text: "x", x: 0, y: 0, index: "a0" })], deletes: [], atomic: true }, cookie);
    expect(cli.status).toBe(409);
  });
});
