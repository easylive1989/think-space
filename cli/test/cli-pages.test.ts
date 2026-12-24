import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { startTestServer, think, TOKEN } from "./helpers";

let url: string;
let stop: () => Promise<void>;
const dir = mkdtempSync(join(tmpdir(), "think-pages-"));
const HTML = "<!doctype html><title>火箭引擎</title><canvas></canvas><script type=module>document.title = 'ran'</script>";

beforeAll(async () => {
  const s = await startTestServer();
  url = s.url;
  stop = () => s.server.shutdown();
  writeFileSync(join(dir, "engine.html"), HTML);
  writeFileSync(join(dir, "chart.html"), "<!doctype html><title>圖表</title><svg></svg>");
  writeFileSync(join(dir, "notes.txt"), "not a page");
  writeFileSync(join(dir, "cover.png"), await sharp({ create: { width: 80, height: 60, channels: 3, background: "#36c" } }).png().toBuffer());
});
afterAll(async () => { await stop(); });

async function ok(args: string[], stdin?: string) {
  const r = await think(url, args, { stdin });
  expect(r.code, r.stderr).toBe(0);
  return r.json;
}
const read = async (spaceId: string) => (await ok(["read", spaceId, "--full"])).elements as any[];
const pageText = async (id: string) => (await fetch(`${url}/api/pages/${id}`, { headers: { authorization: `Bearer ${TOKEN}` } })).text();

describe("think and 互動頁", () => {
  it("uploads a page, named by its <title> or --title, once per file", async () => {
    const first = await ok(["page", "upload", join(dir, "engine.html")]);
    expect(first).toMatchObject({ title: "火箭引擎", bytes: Buffer.byteLength(HTML), existing: false, markdown: `![火箭引擎](/api/pages/${first.id})` });
    expect(await pageText(first.id)).toBe(HTML);
    const again = await ok(["page", "upload", join(dir, "engine.html"), "--title", "別的"]);
    expect(again).toMatchObject({ id: first.id, title: "火箭引擎", existing: true });
    const named = await ok(["page", "upload", join(dir, "chart.html"), "--title", "成長 [圖]"]);
    expect(named).toMatchObject({ title: "成長 [圖]", markdown: `![成長 圖](/api/pages/${named.id})` });
  });

  it("refuses what is not a page, and a file it cannot read", async () => {
    const r = await think(url, ["page", "upload", join(dir, "notes.txt")]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("不是 HTML 檔");
    expect((await think(url, ["page", "upload", join(dir, "nope.html")])).stderr).toContain("nope.html");
  });

  it("places a page on a space by its file or its id, with a cover, and reads it back as a page", async () => {
    const space = (await ok(["space", "create", "互動頁白板"])).space.id as string;
    const uploaded = await ok(["page", "upload", join(dir, "engine.html")]);
    const ops = [
      { op: "add", type: "page", file: join(dir, "chart.html"), x: 0, y: 0, coverFile: join(dir, "cover.png") },
      { op: "add", type: "page", page: uploaded.id, title: "引擎（新名字）", x: 700, y: 0, width: 400, height: 300 },
    ];
    await ok(["apply", space, "-"], JSON.stringify(ops));
    const pages = (await read(space)).filter((e) => e.kind === "page").sort((a, b) => a.x - b.x);
    expect(pages).toHaveLength(2);
    expect(pages[0]).toMatchObject({ x: 0, y: 0, width: 640, height: 420, title: "成長 [圖]" }); // the name it was first uploaded with
    expect(pages[0].cover).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(await pageText(pages[0].page)).toContain("<svg>");
    expect(pages[1]).toMatchObject({ page: uploaded.id, title: "引擎（新名字）", x: 700, width: 400, height: 300 });
  });

  it("refuses to place a page that is not there, writing nothing", async () => {
    const space = (await ok(["space", "create", "沒有的互動頁"])).space.id as string;
    const r = await think(url, ["apply", space, "-"], { stdin: JSON.stringify([
      { op: "add", type: "sticky", text: "先放的", x: 0, y: 0 },
      { op: "add", type: "page", page: "00000000-0000-4000-8000-000000000000", x: 0, y: 300 },
    ]) });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("找不到");
    expect(await read(space)).toEqual([]);
  });

  it("refuses a cover that is not an image's id, writing nothing", async () => {
    const space = (await ok(["space", "create", "封面打錯"])).space.id as string;
    const uploaded = await ok(["page", "upload", join(dir, "engine.html")]);
    const r = await think(url, ["apply", space, "-"], { stdin: JSON.stringify([{ op: "add", type: "page", page: uploaded.id, cover: "typo", x: 0, y: 0 }]) });
    expect([r.code, r.stderr.includes("cover")]).toEqual([1, true]);
    expect(await read(space)).toEqual([]);
  });

  it("uploads the pages an article shows from files here, as it does images", async () => {
    writeFileSync(join(dir, "note.md"), "看圖\n\n![引擎](engine.html)\n\n`![x](engine.html)`\n");
    const article = (await ok(["article", "create", "有互動頁", "--file", join(dir, "note.md")])).article;
    expect(article.body).toMatch(/!\[引擎\]\(\/api\/pages\/[A-Za-z0-9_-]+\)/);
    expect(article.body).toContain("`![x](engine.html)`");
  });
});
