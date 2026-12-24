import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkSite, WORKER_MAX } from "../scripts/check-site.mjs";

function site(files: Record<string, string | Buffer>) {
  const dir = mkdtempSync(join(tmpdir(), "think-trial-check-"));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}
const good = { "index.html": "<!doctype html>", "sw.js": 'fetch("/api/trial/build")', "sqlite3.wasm": Buffer.from([0]), _headers: "/*" };

describe("the built trial site, before it is deployed", () => {
  it("passes when it has its files and its own Service Worker", () => {
    expect(checkSite(site(good))).toEqual([]);
  });

  it("fails without a file it needs, with the site's Service Worker, or with one too big", () => {
    const { _headers: _, ...noHeaders } = good;
    expect(checkSite(site(noHeaders))).toEqual(["_headers is missing"]);
    expect(checkSite(site({ ...good, "sw.js": "self.registration.unregister();" }))).toEqual(["sw.js is not the trial's Service Worker"]);
    const big = `fetch("/api/trial/build")${" ".repeat(WORKER_MAX)}`;
    expect(checkSite(site({ ...good, "sw.js": big }))).toEqual([`sw.js is ${big.length} bytes (at most ${WORKER_MAX})`]);
  });
});
