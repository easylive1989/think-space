import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startTestServer, think } from "./helpers";

let url: string;
let stop: () => Promise<void>;

const ok = async (args: string[]) => {
  const r = await think(url, args);
  expect(r.code, `${args.join(" ")}: ${r.stderr}`).toBe(0);
  return r.json;
};

beforeAll(async () => {
  const s = await startTestServer();
  url = s.url;
  stop = () => s.server.shutdown();
  const space = (await ok(["space", "create", "雙歷程理論"])).space.id as string;
  for (const [i, text] of ["雙歷程理論：系統一", "雙歷程理論：系統二", "雙歷程理論的批評"].entries()) {
    await ok(["add", "sticky", space, "--text", text, "--x", String(i * 240), "--y", "0"]);
  }
  await ok(["article", "create", "快思慢想讀書筆記", "--text", "雙歷程理論把思考分成兩種"]);
  await ok(["article", "create", "另一篇", "--text", "也談雙歷程理論"]);
});
afterAll(async () => { await stop(); });

describe("think search", () => {
  it("finds spaces, cards and articles at once by default", async () => {
    const r = await ok(["search", "雙歷程理論"]);
    expect(r.spaces).toHaveLength(1);
    expect(r.elements).toHaveLength(3);
    expect(r.articles).toHaveLength(2);
  });

  it("keeps only the kinds asked for, with the other lists empty", async () => {
    const articles = await ok(["search", "雙歷程理論", "--kind", "article"]);
    expect(articles).toMatchObject({ query: "雙歷程理論", spaces: [], elements: [], books: [], highlights: [] });
    expect(articles.articles).toHaveLength(2);
    const both = await ok(["search", "雙歷程理論", "--kind", "card,space"]);
    expect(both.articles).toEqual([]);
    expect(both.elements).toHaveLength(3);
    expect(both.spaces).toHaveLength(1);
  });

  it("asks for at most --limit of each kind", async () => {
    const r = await ok(["search", "雙歷程理論", "--limit", "1"]);
    expect(r.elements).toHaveLength(1);
    expect(r.articles).toHaveLength(1);
  });

  it("explains a --limit or --kind it cannot use", async () => {
    for (const bad of ["0", "101", "2.5", "幾個"]) {
      const r = await think(url, ["search", "雙歷程理論", "--limit", bad]);
      expect(r.code, bad).not.toBe(0);
      expect(r.stderr, bad).toContain("--limit");
    }
    const r = await think(url, ["search", "雙歷程理論", "--kind", "note"]);
    expect(r.code).not.toBe(0);
    expect(r.stderr).toContain("space、card、article、book、highlight");
  });
});
