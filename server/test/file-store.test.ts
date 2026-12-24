import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db/open";
import { createFileStore, isFileId, type FileStore } from "../src/files/file-store";
import type { ProcessedImage } from "../src/files/process";

const img: ProcessedImage = { display: Buffer.from("display-bytes"), thumb: Buffer.from("thumb-bytes"), width: 30, height: 20, sha256: "ab".repeat(32) };
const FILE1 = "file000000000000000001";
const FIXED = "fixedIdfixedIdfixedId0";

let dir: string; let files: FileStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "files-"));
  const db = openDb(":memory:");
  let n = 0;
  files = createFileStore(db, { dir, now: () => 1000, newId: () => `file${String(++n).padStart(18, "0")}` });
});

describe("file store", () => {
  it("refuses ids that are not file ids, so nothing escapes the files directory", async () => {
    await expect(files.save(img, "../escaped")).rejects.toThrow();
    expect(await files.read("../escaped", "display")).toBeUndefined();
    expect(files.meta("../escaped")).toBeUndefined();
    expect(isFileId("AbCdEfGhIjKlMnOpQrStUv")).toBe(true);
    expect(isFileId("../escaped")).toBe(false);
  });

  it("saves both variants and their metadata", async () => {
    const meta = await files.save(img);
    expect(meta).toEqual({ id: FILE1, width: 30, height: 20, bytes: 13, sha256: "ab".repeat(32) });
    expect(files.meta(FILE1)).toEqual(meta);
    expect((await files.read(FILE1, "display"))!.toString()).toBe("display-bytes");
    expect((await files.read(FILE1, "thumb"))!.toString()).toBe("thumb-bytes");
    expect(readdirSync(dir).sort()).toEqual([`${FILE1}.display.webp`, `${FILE1}.thumb.webp`]);
  });

  it("reports files missing from disk while keeping metadata", async () => {
    await files.save(img);
    rmSync(join(dir, `${FILE1}.display.webp`));
    expect(await files.read(FILE1, "display")).toBeUndefined();
    expect(files.meta(FILE1)).toBeDefined();
  });

  it("restores under a given id", async () => {
    expect((await files.save(img, FIXED)).id).toBe(FIXED);
    expect(await files.read(FIXED, "thumb")).toBeDefined();
  });
});
