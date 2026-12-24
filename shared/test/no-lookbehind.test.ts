import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";

// the web bundle loads this code too, and Safari before 16.4 cannot even parse a lookbehind: the whole app would fail
describe("shared code", () => {
  it("has no regex lookbehind", () => {
    const dir = new URL("../src/", import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(readFileSync(new URL(f, dir), "utf8"), f).not.toMatch(/\(\?<[=!]/);
  });
});
