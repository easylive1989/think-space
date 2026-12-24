import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZipWriter } from "../../src/infrastructure/export/zip-writer";

async function* chunks(...parts: string[]) {
  for (const p of parts) yield Buffer.from(p);
}

async function zipOf(limit?: number) {
  const parts: Uint8Array[] = [];
  const zip = new ZipWriter({ write: (c) => void parts.push(c) }, Date.UTC(2026, 10, 18, 4, 5, 6), limit);
  await zip.addText("文章/未分類/筆記.md", "# 標題\n\n" + "內文".repeat(1000));
  await zip.addFile("檔案/a.webp", chunks("RIFF", "....", "WEBP"));
  await zip.addFile("檔案/empty.bin", chunks());
  await zip.finish();
  const file = join(mkdtempSync(join(tmpdir(), "zip-")), "x.zip");
  writeFileSync(file, Buffer.concat(parts));
  return file;
}

/** what Python's zipfile reads back: each name, its size, its content (text) and the time it says */
const READ = `
import sys, zipfile, json
z = zipfile.ZipFile(sys.argv[1])
print(json.dumps([[i.filename, i.file_size, z.read(i).decode("utf-8"), list(i.date_time)] for i in z.infolist()], ensure_ascii=False))
`;

describe("ZipWriter", () => {
  for (const [what, limit] of [["a small zip", undefined], ["a zip past the 4 GB mark (ZIP64)", 0]] as const) {
    it(`writes ${what} that unzip tests clean and Python reads back`, async () => {
      const file = await zipOf(limit);
      expect(execFileSync("unzip", ["-t", file], { env: { ...process.env, LC_ALL: "C.UTF-8" } }).toString()).toContain("No errors detected");
      const read = JSON.parse(execFileSync("python3", ["-I", "-c", READ, file]).toString());
      expect(read).toEqual([
        ["文章/未分類/筆記.md", Buffer.byteLength("# 標題\n\n" + "內文".repeat(1000)), "# 標題\n\n" + "內文".repeat(1000), [2026, 11, 18, 12, 5, 6]],
        ["檔案/a.webp", 12, "RIFF....WEBP", [2026, 11, 18, 12, 5, 6]],
        ["檔案/empty.bin", 0, "", [2026, 11, 18, 12, 5, 6]],
      ]);
    });
  }
  it("deflates text", async () => {
    const parts: Uint8Array[] = [];
    const zip = new ZipWriter({ write: (c) => void parts.push(c) }, 0);
    await zip.addText("a.txt", "a".repeat(100_000));
    await zip.finish();
    expect(Buffer.concat(parts).length).toBeLessThan(2000);
  });

  it("deflates text given a part at a time, and ends a file that fails partway with what was read", async () => {
    const parts: Uint8Array[] = [];
    const zip = new ZipWriter({ write: (c) => void parts.push(c) }, Date.UTC(2026, 10, 18));
    await zip.addText("data.json", ["[", "\"一\"", ",", "\"二\"", "]"]);
    async function* broken() {
      yield Buffer.from("前半");
      throw new Error("EIO");
    }
    expect(await zip.addFile("書/壞的.pdf", broken())).toBe(false);
    expect(await zip.addFile("書/好的.pdf", chunks("%PDF-"))).toBe(true);
    await zip.finish();
    const file = join(mkdtempSync(join(tmpdir(), "zip-")), "x.zip");
    writeFileSync(file, Buffer.concat(parts));
    const read = JSON.parse(execFileSync("python3", ["-I", "-c", READ, file]).toString());
    expect(read.map((r: unknown[]) => [r[0], r[2]])).toEqual([["data.json", '["一","二"]'], ["書/壞的.pdf", "前半"], ["書/好的.pdf", "%PDF-"]]);
  });
});
