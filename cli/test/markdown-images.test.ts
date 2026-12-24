import { describe, expect, it } from "vitest";
import { withUploadedImages } from "../src/commands";
import type { Api } from "../src/api";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "md-img-"));
for (const f of ["a.png", "img(1).png", "50%.png", "b c.png"]) writeFileSync(join(dir, f), "x");
let n = 0;
const uploaded: string[] = [];
const api = { upload: async () => { uploaded.push(String(++n)); return { id: `f${n}`, width: 1, height: 1 }; } } as unknown as Api;

describe("withUploadedImages", () => {
  it("uploads local images, with any kind of title and brackets in the path", async () => {
    const out = await withUploadedImages(api, [
      `![a](a.png "t")`, `![b](img(1).png 't')`, `![c](50%.png (t))`, `![d](<b c.png>)`, `![e](a.png)`,
    ].join("\n"), dir);
    const lines = out.split("\n");
    expect(lines[0]).toMatch(/^!\[a\]\(\/api\/files\/f\d+\/display "t"\)$/);
    expect(lines[1]).toMatch(/^!\[b\]\(\/api\/files\/f\d+\/display 't'\)$/);
    expect(lines[2]).toMatch(/^!\[c\]\(\/api\/files\/f\d+\/display \(t\)\)$/);
    expect(lines[3]).toMatch(/^!\[d\]\(\/api\/files\/f\d+\/display\)$/);
    // the same file once
    expect(lines[4]!.slice(4)).toBe(lines[0]!.slice(4).replace(' "t"', ""));
  });

  it("leaves code and escaped images alone", async () => {
    const md = [
      "`![x](missing.png)` in a span", "\\![x](missing.png)", "", "    ![x](missing.png)", "",
      "````", "```", "![x](missing.png)", "```", "````", "~~~", "![x](missing.png)", "~~~",
    ].join("\n");
    expect(await withUploadedImages(api, md, dir)).toBe(md);
  });

  it("stops at an image it cannot read", async () => {
    await expect(withUploadedImages(api, "![x](nope.png)", dir)).rejects.toThrow("nope.png");
  });
});
