import { describe, it, expect, beforeAll, afterAll } from "vitest";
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
async function call(method: string, path: string, body: unknown) {
  const res = await fetch(`${url}${path}`, {
    method, headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  expect(res.ok, `${method} ${path}`).toBe(true);
  return res.json();
}
const space = async (name: string) => (await ok(["space", "create", name])).space.id as string;
const read = async (spaceId: string) => new Map<string, any>((await ok(["read", spaceId, "--full"])).elements.map((e: any) => [e.id, e]));

/** a highlight typed in by hand, put into each space */
async function highlightIn(quote: string, ...spaces: string[]) {
  const item = await call("POST", "/api/highlights", { quote, color: "green", source: "原子習慣 p.32" });
  const cards: string[] = [];
  for (const s of spaces) cards.push((await call("POST", `/api/spaces/${s}/highlights`, { highlightId: item.highlight.id })).element.id);
  return { id: item.highlight.id as string, cards };
}

describe("think and highlights' cards", () => {
  it("reads a highlight's card as a quote: its words, colour, highlight and other spaces", async () => {
    const a = await space("畫線甲");
    const b = await space("畫線乙");
    const { id, cards: [inA, inB] } = await highlightIn("習慣是複利", a, b);
    expect((await read(a)).get(inA!)).toEqual({
      kind: "quote", id: inA, x: expect.any(Number), y: expect.any(Number), width: 280, height: expect.any(Number), frameId: null,
      text: "習慣是複利\n\n— 原子習慣 p.32", color: "green", mentions: [],
      highlight: { id, alsoIn: [{ spaceId: b, space: "畫線乙", id: inB }] },
    });
  });

  it("moves a highlight's card, but leaves what it says to the website", async () => {
    const a = await space("畫線丙");
    const { cards: [card] } = await highlightIn("改不了的字", a);
    await ok(["update", a, card!, "--x", "500", "--y", "40"]);
    expect((await read(a)).get(card!)).toMatchObject({ x: 500, y: 40, text: "改不了的字\n\n— 原子習慣 p.32" });
    for (const args of [["--text", "新的字"], ["--color", "#ffadad"]]) {
      const r = await think(url, ["update", a, card!, ...args]);
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("畫線卡請在網站上改");
    }
    // removing it here removes only this card
    await ok(["delete", a, card!]);
    expect((await read(a)).has(card!)).toBe(false);
  });

  it("does not place or unshare a highlight's card as a shared card", async () => {
    const a = await space("畫線丁");
    const b = await space("畫線戊");
    const { cards: [card] } = await highlightIn("只能用網站放", a);
    const placed = await think(url, ["card", "place", card!, "--space", b]);
    expect(placed.code).toBe(1);
    expect(placed.stderr).toContain("畫線卡");
    const unshared = await think(url, ["card", "unshare", card!]);
    expect(unshared.code).toBe(1);
    expect(unshared.stderr).toContain("畫線卡");
  });
});
