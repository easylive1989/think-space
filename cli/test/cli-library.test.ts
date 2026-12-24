import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestServer, think, TOKEN } from "./helpers";

let url: string;
let stop: () => Promise<void>;

const library = [
  { id: "db", name: "資料庫", status: "unpublished", created: 1, elements: [
    { id: "r", type: "rectangle", x: 0, y: 20, width: 100, height: 80, groupIds: [], frameId: null, boundElements: [{ id: "t", type: "text" }], isDeleted: false },
    { id: "t", type: "text", x: 30, y: 50, width: 30, height: 20, text: "DB", originalText: "DB", containerId: "r", groupIds: [], frameId: null, isDeleted: false },
  ] },
  { id: "shot", name: "截圖", status: "unpublished", created: 2, elements: [{ id: "i", type: "image", x: 0, y: 0, width: 10, height: 10, fileId: "f" }] },
];

beforeAll(async () => {
  const s = await startTestServer();
  url = s.url;
  stop = () => s.server.shutdown();
  const res = await fetch(`${url}/api/library`, {
    method: "PUT", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ items: library, base: 0 }),
  });
  expect(res.status).toBe(200);
});
afterAll(async () => { await stop(); });

async function ok(args: string[], stdin?: string) {
  const r = await think(url, args, { stdin });
  expect(r.code, r.stderr).toBe(0);
  return r.json;
}

describe("think and the library (素材庫)", () => {
  it("lists the items: what each is and whether it can be placed, filtered by a word", async () => {
    expect(await ok(["library"])).toEqual([
      { id: "db", name: "資料庫", width: 100, height: 80, elements: 2, shapes: { rectangle: 1, text: 1 }, texts: ["DB"], placeable: true },
      expect.objectContaining({ id: "shot", placeable: false }),
    ]);
    expect((await ok(["library", "--query", "db"])).map((i: { id: string }) => i.id)).toEqual(["db"]);
  });

  it("places an item by name in a frame, an arrow bound to it, in one write", async () => {
    const spaceId = (await ok(["space", "create", "素材"])).space.id as string;
    const out = await ok(["apply", spaceId, "-"], JSON.stringify([
      { op: "add", type: "frame", ref: "f", name: "架構", x: 0, y: 0, width: 800, height: 600 },
      { op: "add", type: "library", ref: "db", item: "資料庫", x: 300, y: 100, frame: "f" },
      { op: "add", type: "sticky", ref: "n", text: "服務", x: 20, y: 100, frame: "f" },
      { op: "add", type: "arrow", from: "n", to: "db" },
    ]));
    const read = await ok(["read", spaceId]);
    const shapes = read.elements.filter((e: { kind: string }) => e.kind === "shape");
    // the label bound in the box reads as the box's
    expect(shapes.map((e: { shapeType: string; x: number; y: number; label?: string }) => [e.shapeType, e.x, e.y, e.label])).toEqual([["rectangle", 300, 100, "DB"]]);
    const frame = read.elements.find((e: { kind: string }) => e.kind === "frame");
    for (const e of shapes) expect(e.frameId).toBe(frame.id);
    expect(read.elements.find((e: { kind: string }) => e.kind === "arrow").to).toBe(shapes[0].id);
    expect(out.ids).toHaveLength(5);
  });

  it("refuses an item it cannot place, writing nothing", async () => {
    const spaceId = (await ok(["space", "create", "素材二"])).space.id as string;
    for (const item of ["截圖", "沒有這個"]) {
      const r = await think(url, ["apply", spaceId, "-"], { stdin: JSON.stringify([
        { op: "add", type: "sticky", text: "x", x: 0, y: 0 },
        { op: "add", type: "library", item, x: 0, y: 0 },
      ]) });
      expect(r.code).not.toBe(0);
      expect(r.stderr).toMatch(item === "截圖" ? /圖片/ : /找不到素材/);
    }
    expect((await ok(["read", spaceId])).elements).toEqual([]);
  });

  it("does not move or delete one shape of an item by its ref", async () => {
    const spaceId = (await ok(["space", "create", "素材三"])).space.id as string;
    for (const op of [{ op: "update", id: "db", x: 900 }, { op: "delete", id: "db" }]) {
      const r = await think(url, ["apply", spaceId, "-"], { stdin: JSON.stringify([{ op: "add", type: "library", ref: "db", item: "db", x: 0, y: 0 }, op]) });
      expect(r.code).not.toBe(0);
      expect(r.stderr).toContain("是素材");
    }
    expect((await ok(["read", spaceId])).elements).toEqual([]);
  });
});
