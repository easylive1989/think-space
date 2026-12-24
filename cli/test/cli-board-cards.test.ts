import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { buildBoardCard } from "@think/shared";
import { startTestServer, think, TOKEN } from "./helpers";

let url: string;
let stop: () => Promise<void>;

beforeAll(async () => {
  const s = await startTestServer();
  url = s.url;
  stop = () => s.server.shutdown();
});
afterAll(async () => { await stop(); });

async function ok(args: string[]) {
  const r = await think(url, args);
  expect(r.code, r.stderr).toBe(0);
  return r.json;
}
const space = async (name: string) => (await ok(["space", "create", name])).space.id as string;
const read = async (spaceId: string) => new Map<string, any>((await ok(["read", spaceId, "--full"])).elements.map((e: any) => [e.id, e]));

describe("think and board cards (白板卡)", () => {
  it("reads a board card as the space it shows, and moves it but changes nothing else", async () => {
    const a = await space("白板卡甲");
    const b = await space("白板卡乙");
    const card = buildBoardCard({ spaceId: b, x: 10, y: 20, index: "a0" });
    const res = await fetch(`${url}/api/spaces/${a}/elements`, {
      method: "PUT", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ upserts: [card], deletes: [] }),
    });
    expect(res.ok).toBe(true);
    expect((await read(a)).get(card.id)).toEqual({ kind: "board", id: card.id, x: 10, y: 20, width: 220, height: 180, frameId: null, space: b });
    await ok(["update", a, card.id, "--x", "300"]);
    expect((await read(a)).get(card.id)).toMatchObject({ x: 300, space: b });
    const r = await think(url, ["update", a, card.id, "--text", "字"]);
    expect(r.code).toBe(1);
  });
});
