import { describe, it, expect } from "vitest";
import { mindOutline, mindTree, type MindNode, type MindNodeData } from "@think/shared";
import { connect, makeApp } from "./helpers";

type App = ReturnType<typeof makeApp>["app"];
const API_TOKEN = "k".repeat(40);
let rpcId = 0;
async function call(app: App, token: string, name: string, args: Record<string, unknown> = {}) {
  const res = await app.request("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, "x-think-apply": "yes" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } }),
  });
  expect(res.status).toBe(200);
  const body = await res.json();
  const text = body.result.content[0].text as string;
  return { isError: body.result.isError === true, text, value: body.result.isError ? undefined : JSON.parse(text) };
}
const setup = () => makeApp({ apiToken: API_TOKEN });
type Services = ReturnType<typeof setup>["services"];
const outline = (services: Services, id: string) =>
  mindOutline(mindTree(services.canvas.open("owner", id)!.elements.map((e) => ({ id: e.id, text: e.text, data: e.data as MindNodeData }) as MindNode))!);

describe("/mcp: mind maps", () => {
  it("makes a mind map, its centre the board's name, and reads it as a tree", async () => {
    const { app, services } = setup();
    const made = (await call(app, API_TOKEN, "create_space", { name: "讀書計畫", kind: "mindmap" })).value;
    expect(made).toMatchObject({ name: "讀書計畫", kind: "mindmap" });
    expect(made.url).toMatch(new RegExp(`/s/${made.id}$`));
    expect(services.spaces.list("owner")[0]).toMatchObject({ id: made.id, kind: "mindmap" });
    const read = (await call(app, API_TOKEN, "read_space", { space: "讀書計畫" })).value;
    expect(read).toMatchObject({ space: { id: made.id, name: "讀書計畫", kind: "mindmap" }, root: { text: "讀書計畫", version: 1 } });
    expect(read).not.toHaveProperty("elements");
    expect(read.root).not.toHaveProperty("children");
    const free = (await call(app, API_TOKEN, "create_space", { name: "白板" })).value;
    expect(free).not.toHaveProperty("kind");
  });

  it("adds nested branches, then changes and moves nodes, by the versions read", async () => {
    const { app, services } = setup();
    const map = (await call(app, API_TOKEN, "create_space", { name: "讀書", kind: "mindmap" })).value;
    const root = (await call(app, API_TOKEN, "read_space", { space: map.id })).value.root;
    const added = await call(app, API_TOKEN, "add_to_mindmap", {
      space: map.id, parent: root.id, nodes: [{ text: "甲", ref: "a", children: [{ text: "甲一" }] }, { text: "乙", ref: "b" }],
    });
    expect(added.isError, added.text).toBe(false);
    expect(added.value.created.map((c: any) => [c.ref ?? null, c.text])).toEqual([["a", "甲"], [null, "甲一"], ["b", "乙"]]);
    expect(added.value.url).toMatch(new RegExp(`/s/${map.id}$`));
    const [a, a1, b] = added.value.created as { id: string; version: number }[];
    const first = await call(app, API_TOKEN, "add_to_mindmap", { space: map.id, parent: a!.id, after: null, nodes: [{ text: "甲零" }] });
    expect(first.isError, first.text).toBe(false);
    expect(outline(services, map.id)).toBe("- 讀書\n  - 甲\n    - 甲零\n    - 甲一\n  - 乙\n");

    const read = (await call(app, API_TOKEN, "read_space", { space: map.id })).value;
    expect(read.root.children[0]).toMatchObject({ id: a!.id, text: "甲", children: [{ text: "甲零" }, { id: a1!.id, text: "甲一" }] });
    const updated = await call(app, API_TOKEN, "update_mindmap", {
      space: map.id, changes: [
        { id: a1!.id, version: a1!.version, text: "第一章", parent: b!.id },
        { id: b!.id, version: b!.version, color: "green", folded: true },
        { id: read.root.id, version: read.root.version, layout: "radial" },
      ],
    });
    expect(updated.isError, updated.text).toBe(false);
    expect(updated.value.updated.map((u: any) => u.id)).toEqual([a1!.id, b!.id, read.root.id]);
    expect(outline(services, map.id)).toBe("- 讀書\n  - 甲\n    - 甲零\n  - 乙\n    - 第一章\n");
    const nodes = services.canvas.open("owner", map.id)!.elements;
    expect(nodes.find((n) => n.id === b!.id)!.data).toMatchObject({ color: "green", folded: true });
    expect(nodes.find((n) => n.id === read.root.id)!.data).toMatchObject({ layout: "radial" });
  });

  it("writes nothing when a node changed since it was read, or a change cannot be made", async () => {
    const { app, services } = setup();
    const map = (await call(app, API_TOKEN, "create_space", { name: "讀書", kind: "mindmap" })).value;
    const root = (await call(app, API_TOKEN, "read_space", { space: map.id })).value.root;
    const [a] = (await call(app, API_TOKEN, "add_to_mindmap", { space: map.id, parent: root.id, nodes: [{ text: "甲", children: [{ text: "甲一" }] }] })).value.created;
    const was = outline(services, map.id);
    const stale = await call(app, API_TOKEN, "update_mindmap", { space: map.id, changes: [{ id: root.id, version: root.version, text: "新的主題" }, { id: a.id, version: a.version + 5, text: "舊的" }] });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain("被改過");
    for (const [name, args] of [
      ["update_mindmap", { space: map.id, changes: [{ id: root.id, version: root.version, parent: a.id }] }],
      ["update_mindmap", { space: map.id, changes: [{ id: a.id, version: a.version, parent: a.id }] }],
      ["add_to_mindmap", { space: map.id, parent: "nope", nodes: [{ text: "x" }] }],
      ["update_mindmap", { space: map.id, changes: [{ id: a.id, version: a.version }] }],
    ] as [string, Record<string, unknown>][]) {
      const r = await call(app, API_TOKEN, name, args);
      expect(r.isError, `${name} ${JSON.stringify(args)}`).toBe(true);
    }
    expect(outline(services, map.id)).toBe(was);
  });

  it("points the free board's tools and the mind map's at each other", async () => {
    const { app, services } = setup();
    const map = (await call(app, API_TOKEN, "create_space", { name: "讀書", kind: "mindmap" })).value;
    const root = (await call(app, API_TOKEN, "read_space", { space: map.id })).value.root;
    const sticky = await call(app, API_TOKEN, "add_to_space", { space: map.id, items: [{ type: "sticky", text: "x" }] });
    expect(sticky.isError).toBe(true);
    expect(sticky.text).toContain("add_to_mindmap");
    const card = await call(app, API_TOKEN, "update_card", { space: map.id, id: root.id, version: root.version, text: "x" });
    expect(card.isError).toBe(true);
    expect(card.text).toContain("update_mindmap");
    const board = services.spaces.create("白板");
    const onBoard = await call(app, API_TOKEN, "add_to_mindmap", { space: board.id, parent: "x", nodes: [{ text: "x" }] });
    expect(onBoard.isError).toBe(true);
    expect(onBoard.text).toContain("add_to_space");
    expect(services.canvas.open("owner", board.id)!.elements).toEqual([]);
  });

  it("refuses a connection allowed to read only, changing nothing", async () => {
    const { app, services } = setup();
    const map = services.spaces.create("讀書", "mindmap");
    const root = services.canvas.open("owner", map.id)!.elements[0]!;
    const { tokens } = await connect(app);
    for (const [name, args] of [
      ["create_space", { name: "新心智圖", kind: "mindmap" }],
      ["add_to_mindmap", { space: map.id, parent: root.id, nodes: [{ text: "x" }] }],
      ["update_mindmap", { space: map.id, changes: [{ id: root.id, version: root.version, text: "x" }] }],
    ] as [string, Record<string, unknown>][]) {
      const r = await call(app, tokens.access_token, name, args);
      expect(r.isError, name).toBe(true);
      expect(r.text).toContain("只能讀");
    }
    expect(services.spaces.list("owner").map((s) => s.name)).toEqual(["讀書"]);
    expect(outline(services, map.id)).toBe("- 讀書\n");
  });
});
