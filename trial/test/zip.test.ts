import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 as nodeCrc32 } from "node:zlib";
import { crc32, MemoryZip } from "../src/zip";

async function* chunks(...parts: string[]) {
  for (const p of parts) yield new TextEncoder().encode(p);
}

/** what Python's zipfile reads back: each name, its size, its content (text) and the time it says */
const READ = `
import sys, zipfile, json
z = zipfile.ZipFile(sys.argv[1])
print(json.dumps([[i.filename, i.file_size, z.read(i).decode("utf-8"), list(i.date_time)] for i in z.infolist()], ensure_ascii=False))
`;

describe("the trial's zip (匯出所有資料)", () => {
  it("computes the CRC-32 zlib does", () => {
    const data = new TextEncoder().encode("試用版的匯出 " + "x".repeat(1000));
    expect(crc32(data)).toBe(nodeCrc32(data));
    expect(crc32(data.subarray(10), crc32(data.subarray(0, 10)))).toBe(nodeCrc32(data));
  });

  it("writes a zip that unzip tests clean and Python reads back", async () => {
    const zip = new MemoryZip(Date.UTC(2026, 11, 19, 4, 5, 6));
    const text = "# 標題\n\n" + "內文".repeat(1000);
    await zip.addText("文章/未分類/筆記.md", text);
    await zip.addText("data.json", ["{", "\"a\":1", "}"]);
    await zip.addFile("檔案/a.webp", chunks("RIFF", "....", "WEBP"));
    await zip.addFile("檔案/empty.bin", chunks());
    await zip.finish();
    const file = join(mkdtempSync(join(tmpdir(), "trial-zip-")), "x.zip");
    writeFileSync(file, zip.bytes());
    expect(execFileSync("unzip", ["-t", file], { env: { ...process.env, LC_ALL: "C.UTF-8" } }).toString()).toContain("No errors detected");
    const at = [2026, 12, 19, 12, 5, 6];
    expect(JSON.parse(execFileSync("python3", ["-I", "-c", READ, file]).toString())).toEqual([
      ["文章/未分類/筆記.md", new TextEncoder().encode(text).length, text, at],
      ["data.json", 7, "{\"a\":1}", at],
      ["檔案/a.webp", 12, "RIFF....WEBP", at],
      ["檔案/empty.bin", 0, "", at],
    ]);
  });

  it("says a file that could not be read to its end, keeping what was read", async () => {
    async function* broken() {
      yield new TextEncoder().encode("前半");
      throw new Error("gone");
    }
    const zip = new MemoryZip(0);
    expect(await zip.addFile("檔案/x.bin", broken())).toBe(false);
    expect(await zip.addFile("檔案/y.bin", chunks("好的"))).toBe(true);
  });
});
