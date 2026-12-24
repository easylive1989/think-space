import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestServer, think } from "./helpers";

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
const sticky = async (spaceId: string, text: string, x = 0, y = 0) =>
  (await ok(["add", "sticky", spaceId, "--text", text, "--x", String(x), "--y", String(y)])).ids[0] as string;
const read = async (spaceId: string) => new Map<string, any>((await ok(["read", spaceId, "--full"])).elements.map((e: any) => [e.id, e]));

describe("think card", () => {
  it("puts a card into another space, to the right of what is there, and reads where it is", async () => {
    const a = await space("共用甲");
    const b = await space("共用乙");
    const idea = await sticky(a, "共用的想法");
    const own = await sticky(b, "乙自己的", 0, 0);
    const placed = await ok(["card", "place", idea, "--space", "共用乙"]);
    expect(placed).toMatchObject({
      id: expect.any(String), cardId: expect.any(String), space: { id: b, name: "共用乙" }, revision: expect.any(Number),
      alsoIn: [{ spaceId: a, space: "共用甲", id: idea }], url: `${url}/s/${b}`,
    });
    const { cardId } = placed;
    const inB = await read(b);
    // right of the sticky already there (200 wide), top-aligned
    expect(inB.get(placed.id)).toMatchObject({ kind: "sticky", text: "共用的想法", x: 280, y: 0 });
    expect(inB.get(placed.id).shared).toEqual({ cardId, alsoIn: [{ spaceId: a, space: "共用甲", id: idea }] });
    expect(inB.get(own).shared).toBeUndefined();
    expect((await read(a)).get(idea).shared).toEqual({ cardId, alsoIn: [{ spaceId: b, space: "共用乙", id: placed.id }] });

    // editing either copy changes both
    await ok(["update", b, placed.id, "--text", "在乙改過"]);
    expect((await read(a)).get(idea).text).toBe("在乙改過");
  });

  it("explains what cannot be placed", async () => {
    const a = await space("放不了甲");
    const b = await space("放不了乙");
    const idea = await sticky(a, "卡");
    await ok(["card", "place", idea, "--space", b]);
    const again = await think(url, ["card", "place", idea, "--space", b]);
    expect(again.code).toBe(1);
    expect(again.stderr).toContain("已經在這個 space");
    const missing = await think(url, ["card", "place", "nope", "--space", b]);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("找不到這張卡");
    const frame = (await ok(["add", "frame", a, "--name", "框", "--x", "0", "--y", "500", "--width", "300", "--height", "200"])).ids[0];
    expect((await think(url, ["card", "place", frame, "--space", b])).stderr).toContain("便利貼");
    expect((await think(url, ["card", "place", idea])).stderr).toContain("--space");
    expect((await think(url, ["card", "place", idea, "--space", "沒有這個"])).stderr).toContain("找不到 space");
  });

  it("makes a copy its space's own again", async () => {
    const a = await space("解除甲");
    const b = await space("解除乙");
    const c = await space("解除丙");
    const idea = await sticky(a, "三處的卡");
    const inB = (await ok(["card", "place", idea, "--space", b])).id;
    await ok(["card", "place", idea, "--space", c]);
    const out = await ok(["card", "unshare", inB]);
    expect(out).toMatchObject({ unshared: inB, space: { id: b, name: "解除乙" }, url: `${url}/s/${b}` });
    expect((await read(b)).get(inB).shared).toBeUndefined();
    expect((await read(a)).get(idea).shared.alsoIn.map((p: any) => p.space)).toEqual(["解除丙"]);
    // the copy keeps its text, and goes its own way from now on
    await ok(["update", b, inB, "--text", "乙自己的版本"]);
    expect((await read(a)).get(idea).text).toBe("三處的卡");

    const alone = await think(url, ["card", "unshare", inB]);
    expect(alone.code).toBe(1);
    expect(alone.stderr).toContain("沒有和其他 space 共用");
    const missing = await think(url, ["card", "unshare", "nope"]);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("找不到");
  });

  it("does not unshare a deleted copy through the copy standing in for it", async () => {
    const a = await space("刪了甲");
    const b = await space("刪了乙");
    const idea = await sticky(a, "會被刪的副本");
    const inB = (await ok(["card", "place", idea, "--space", b])).id;
    await ok(["delete", b, inB]);
    const r = await think(url, ["card", "unshare", inB]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("找不到");
  });
});
