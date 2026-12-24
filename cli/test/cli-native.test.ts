import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startTestServer, think, TOKEN } from "./helpers";

let url: string;
let stop: () => Promise<void>;
beforeAll(async () => {
  const s = await startTestServer();
  url = s.url;
  stop = () => s.server.shutdown();
});
afterAll(async () => { await stop(); });

async function ok(args: string[], stdin?: string) {
  const r = await think(url, args, { stdin });
  expect(r.code, r.stderr).toBe(0);
  return r.json;
}
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#a0c4ff"/></svg>`;

describe("think and Excalidraw's own elements", () => {
  it("draws a labelled shape, text, a line, a drawing and an arrow, and reads them back", async () => {
    const spaceId = (await ok(["space", "create", "原生"])).space.id as string;
    const out = await ok(["apply", spaceId, "-"], JSON.stringify([
      { op: "add", type: "shape", ref: "r", shape: "rectangle", x: 0, y: 0, width: 200, height: 100, label: "開始", fill: "blue" },
      { op: "add", type: "text", ref: "t", text: "注意", x: 0, y: 200, color: "red" },
      { op: "add", type: "line", points: [[0, 300], [100, 350]], arrowhead: "end" },
      { op: "add", type: "draw", points: [[0, 400], [5, 405], [9, 401]], stroke: "purple" },
      { op: "add", type: "arrow", from: "t", to: "r", label: "看", stroke: "green" },
    ]));
    expect(out.ids).toHaveLength(7);
    const read = await ok(["read", spaceId]);
    expect(read.elements).toHaveLength(5);
    const [rect, text, line, draw, arrow] = read.elements;
    expect(rect).toMatchObject({ kind: "shape", shapeType: "rectangle", label: "開始", fill: "blue" });
    expect(text).toMatchObject({ shapeType: "text", text: "注意", stroke: "red" });
    expect(line).toMatchObject({ kind: "arrow", points: [[0, 300], [100, 350]], arrowhead: "end" });
    expect(draw).toMatchObject({ shapeType: "freedraw", stroke: "purple" });
    expect(arrow).toMatchObject({ kind: "arrow", from: text.id, to: rect.id, label: "看", stroke: "green" });

    await ok(["update", spaceId, rect.id, "--label", "改了", "--x", "300"]);
    await ok(["update", spaceId, text.id, "--text", "新字"]);
    const again = await ok(["read", spaceId]);
    expect(again.elements[0]).toMatchObject({ label: "改了", x: 300 });
    expect(again.elements[1]).toMatchObject({ text: "新字" });
  });

  it("refuses what it cannot draw, writing nothing", async () => {
    const spaceId = (await ok(["space", "create", "原生二"])).space.id as string;
    for (const op of [
      { op: "add", type: "shape", shape: "star", x: 0, y: 0 },
      { op: "add", type: "shape", shape: "rectangle", x: 0, y: 0, fill: "red" },
      { op: "add", type: "line", points: [[0, 0]] },
    ]) {
      const r = await think(url, ["apply", spaceId, "-"], { stdin: JSON.stringify([op]) });
      expect(r.code, JSON.stringify(op)).not.toBe(0);
    }
    expect((await ok(["read", spaceId])).elements).toEqual([]);
  });
});

describe("think and images for articles", () => {
  it("uploads an image and prints its markdown", async () => {
    const dir = mkdtempSync(join(tmpdir(), "think-img-"));
    writeFileSync(join(dir, "a.svg"), SVG);
    const out = await ok(["file", "upload", join(dir, "a.svg"), "--title", "藍"]);
    expect(out).toMatchObject({ id: expect.any(String), width: 40, height: 20, markdown: `![藍](/api/files/${out.id}/display)` });
  });

  it("uploads the local images an article's markdown points at, and leaves addresses alone", async () => {
    const dir = mkdtempSync(join(tmpdir(), "think-art-"));
    mkdirSync(join(dir, "pics"));
    writeFileSync(join(dir, "pics", "a.svg"), SVG);
    writeFileSync(join(dir, "notes.md"), "# 筆記\n\n![圖](pics/a.svg)\n\n![網路的](https://example.com/x.png)\n\n![站內](/api/files/abc/display)\n\n```md\n![範例](not-here.png)\n```\n");
    const out = await ok(["article", "create", "有圖", "--file", join(dir, "notes.md")]);
    const body = out.article.body as string;
    expect(body).toMatch(/!\[圖\]\(\/api\/files\/[A-Za-z0-9_-]+\/display\)/);
    expect(body).toContain("![網路的](https://example.com/x.png)");
    expect(body).toContain("![站內](/api/files/abc/display)");
    expect(body).toContain("![範例](not-here.png)");
    const id = /\/api\/files\/([A-Za-z0-9_-]+)\/display/.exec(body)![1];
    const res = await fetch(`${url}/api/files/${id}/display`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(res.status).toBe(200);

    // updating: the same, against the version read
    writeFileSync(join(dir, "v2.md"), "![新圖](pics/a.svg)\n");
    const updated = await ok(["article", "update", out.article.id, "--base", String(out.article.version), "--file", join(dir, "v2.md")]);
    expect(updated.article.body).toMatch(/^!\[新圖\]\(\/api\/files\/[A-Za-z0-9_-]+\/display\)/);
  });

  it("writes nothing when an image cannot be read", async () => {
    const dir = mkdtempSync(join(tmpdir(), "think-miss-"));
    writeFileSync(join(dir, "notes.md"), "![不見了](missing.png)\n");
    const before = (await ok(["articles"])).length;
    const r = await think(url, ["article", "create", "壞的", "--file", join(dir, "notes.md")]);
    expect(r.code).not.toBe(0);
    expect(r.stderr).toContain("missing.png");
    expect((await ok(["articles"])).length).toBe(before);
  });
});
