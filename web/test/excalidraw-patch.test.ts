import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PATCHES, VERSION, findExcalidraw, patchExcalidraw, unpatched } from "../scripts/patch-excalidraw.mjs";

/** a stand-in for the package: each patched file holds what the patch needs and the text it replaces */
function fakePackage(version = VERSION, skip?: string) {
  const root = mkdtempSync(join(tmpdir(), "excalidraw-"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "@excalidraw/excalidraw", version }));
  const files = new Map<string, string>();
  for (const p of PATCHES) {
    const before = files.get(p.file) ?? `${p.needs}\n`;
    files.set(p.file, p.from === skip ? before : `${before}${p.from}\n`);
  }
  for (const [file, text] of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

describe("the Excalidraw patch: no link icon on cards and embeds", () => {
  it("is applied to the installed Excalidraw", () => {
    const root = findExcalidraw(import.meta.dirname);
    expect(root).toBeDefined();
    expect(unpatched(root!)).toEqual([]);
  });

  it("covers both builds", () => {
    expect(new Set(PATCHES.map((p) => p.file.split("/")[1]))).toEqual(new Set(["dev", "prod"]));
  });

  it("applies each change once, and again changes nothing", () => {
    const root = fakePackage();
    expect(unpatched(root)).toHaveLength(PATCHES.length);
    expect(patchExcalidraw(root)).toBe(PATCHES.length);
    expect(unpatched(root)).toEqual([]);
    const after = PATCHES.map((p) => readFileSync(join(root, p.file), "utf8"));
    expect(patchExcalidraw(root)).toBe(0);
    expect(PATCHES.map((p) => readFileSync(join(root, p.file), "utf8"))).toEqual(after);
  });

  it("refuses another version, so an upgrade is checked by hand", () => {
    expect(() => patchExcalidraw(fakePackage("0.18.2"))).toThrow(/0\.18\.1/);
  });

  it("fails when the code to change is not there, naming the file", () => {
    // the last one: by then the others have been worked out, and none may be written
    const missing = PATCHES.at(-1)!;
    const root = fakePackage(VERSION, missing.from);
    expect(() => patchExcalidraw(root)).toThrow(missing.file);
    // nothing is half done
    expect(unpatched(root)).toHaveLength(PATCHES.length);
  });
});
