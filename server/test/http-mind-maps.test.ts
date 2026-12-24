import { describe, it, expect } from "vitest";
import { buildCard, buildMindNode } from "@think/shared";
import { makeApp, login, json } from "./helpers";

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  const made = await ctx.app.request("/api/spaces", { method: "POST", ...json({ name: "讀書計畫", kind: "mindmap" }, cookie) });
  const map = await made.json();
  const opened = await (await ctx.app.request(`/api/spaces/${map.id}/elements`, { headers: { cookie } })).json();
  return { ...ctx, cookie, map, root: opened.elements[0] };
}
const put = (app: any, space: string, body: unknown, cookie?: string) =>
  app.request(`/api/spaces/${space}/elements`, { method: "PUT", ...json(body, cookie) });

describe("mind maps (心智圖) API", () => {
  it("makes a mind map with its centre, and tells the owner what it is", async () => {
    const { app, cookie, map, root } = await setup();
    expect(map).toMatchObject({ name: "讀書計畫", kind: "mindmap" });
    expect(root).toMatchObject({ kind: "node", text: "讀書計畫", data: { type: "mind", parent: null } });
    const listed = await (await app.request("/api/spaces", { headers: { cookie } })).json();
    expect(listed.find((s: any) => s.id === map.id)).toMatchObject({ kind: "mindmap" });
    const seen = await (await app.request(`/api/spaces/${map.id}/elements`, { headers: { cookie } })).json();
    expect(seen.space).toMatchObject({ kind: "mindmap" });
    expect(seen.elements).toHaveLength(1);
  });

  it("takes no kind it does not know, and never changes a board's kind", async () => {
    const { app, cookie, map } = await setup();
    const bad = await app.request("/api/spaces", { method: "POST", ...json({ name: "x", kind: "venn" }, cookie) });
    expect(bad.status).toBe(400);
    const patched = await app.request(`/api/spaces/${map.id}`, { method: "PATCH", ...json({ kind: "mindmap", name: "改" }, cookie) });
    expect(patched.status).toBe(400);
    expect(await (await app.request("/api/spaces", { method: "POST", ...json({ name: "白板" }, cookie) })).json()).not.toHaveProperty("kind");
  });

  it("saves nodes, and refuses one that is not exactly a node", async () => {
    const { app, cookie, map, root } = await setup();
    const child = buildMindNode({ text: "第一章", parent: root.id, order: "a1" });
    const ok = await (await put(app, map.id, { upserts: [child], deletes: [], base: { [child.id]: 0 } }, cookie)).json();
    expect(ok.versions).toEqual({ [child.id]: 1 });
    for (const data of [{ ...child.data, extra: 1 }, { ...child.data, parent: child.id }, { type: "mind", parent: root.id }]) {
      const res = await put(app, map.id, { upserts: [{ ...child, data }], deletes: [] }, cookie);
      expect(res.status, JSON.stringify(data)).toBe(400);
    }
    const long = await put(app, map.id, { upserts: [{ ...child, text: "字".repeat(5001) }], deletes: [] }, cookie);
    expect(long.status).toBe(400);
  });

  it("puts nothing of a free board on a mind map, nor a node on a free board", async () => {
    const { app, cookie, map, services } = await setup();
    const board = services.spaces.create("白板");
    const sticky = buildCard({ kind: "sticky", text: "x", x: 0, y: 0, index: "a0" });
    const onMap = await put(app, map.id, { upserts: [sticky], deletes: [] }, cookie);
    expect(onMap.status).toBe(409);
    expect(await onMap.json()).toEqual({ error: "wrong_board_kind" });
    const onBoard = await put(app, board.id, { upserts: [buildMindNode({ text: "x", parent: "r", order: "a0" })], deletes: [] }, cookie);
    expect(onBoard.status).toBe(409);
  });

  it("keeps the centre", async () => {
    const { app, cookie, map, root } = await setup();
    const res = await put(app, map.id, { upserts: [], deletes: [root.id] }, cookie);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_mind_map" });
  });

  it("puts no card nor highlight on a mind map", async () => {
    const { app, cookie, map, services } = await setup();
    const board = services.spaces.create("白板");
    const sticky = buildCard({ kind: "sticky", text: "x", x: 0, y: 0, index: "a0" });
    services.canvas.save(board.id, { upserts: [sticky], deletes: [] });
    const placed = await app.request(`/api/spaces/${map.id}/cards`, { method: "POST", ...json({ from: sticky.id }, cookie) });
    expect(placed.status).toBe(409);
    expect(await placed.json()).toEqual({ error: "wrong_board_kind" });
    const { highlight } = services.highlights.create({ quote: "一段", source: "紙本" });
    const quoted = await app.request(`/api/spaces/${map.id}/highlights`, { method: "POST", ...json({ highlightId: highlight.id }, cookie) });
    expect(quoted.status).toBe(409);
    expect(await quoted.json()).toEqual({ error: "wrong_board_kind" });
  });

  it("finds a node's words, and names the board's kind where it is found", async () => {
    const { app, cookie, map, root, services } = await setup();
    const child = buildMindNode({ text: "專注力的練習", parent: root.id, order: "a1" });
    await put(app, map.id, { upserts: [child], deletes: [] }, cookie);
    const found = await (await app.request(`/api/search?q=${encodeURIComponent("專注力")}`, { headers: { cookie } })).json();
    expect(found.elements[0].element).toMatchObject({ id: child.id, kind: "node", spaceId: map.id, boardKind: "mindmap" });
    const spaces = await (await app.request(`/api/search?q=${encodeURIComponent("讀書")}`, { headers: { cookie } })).json();
    expect(spaces.spaces[0]).toMatchObject({ id: map.id, kind: "mindmap" });
    const looked = await (await app.request(`/api/elements/lookup?ids=${map.id}`, { headers: { cookie } })).json();
    expect(looked[0]).toMatchObject({ kind: "space", boardKind: "mindmap" });
  });
});
