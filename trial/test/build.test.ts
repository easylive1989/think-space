import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildTrialWorker } from "../scripts/build.mjs";
import { TRIAL_WORKER_PACKAGES } from "../src/worker-packages";
import { servesHost, trialHostsFrom } from "../src/hosts";

describe("the trial's Service Worker build", () => {
  it("is one file small enough to start quickly, with no Node in it, and SQLite's wasm beside it", async () => {
    const outDir = mkdtempSync(join(tmpdir(), "trial-sw-"));
    const { metafile, sw, wasm } = await buildTrialWorker({ outDir, hosts: ["try.thinkspace.page"], release: "test" });
    expect(statSync(sw).size).toBeLessThan(1_500_000);
    expect(statSync(wasm).size).toBeGreaterThan(500_000);
    expect(Object.keys(metafile.inputs).filter((p) => /better-sqlite3|sharp|linkedom|defuddle|^node:/.test(p))).toEqual([]);
    const code = readFileSync(sw, "utf8");
    // the hosts it works on are the ones it was built for: no others slip in
    expect(code).toContain('["try.thinkspace.page"]');
    // what it carries is the list its licenses page credits
    const bundled = Object.keys(metafile.inputs).flatMap((input) => input.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1] ?? []);
    expect([...new Set(bundled)].sort()).toEqual([...TRIAL_WORKER_PACKAGES].sort());
  }, 60_000);

  it("works on the hosts it is built for only", () => {
    expect(trialHostsFrom(undefined)).toEqual(["try.thinkspace.page"]);
    expect(trialHostsFrom(" localhost, 127.0.0.1 ")).toEqual(["localhost", "127.0.0.1"]);
    expect(servesHost("try.thinkspace.page", ["try.thinkspace.page"])).toBe(true);
    expect(servesHost("TRY.thinkspace.page", ["try.thinkspace.page"])).toBe(true);
    expect(servesHost("paul.thinkspace.page", ["try.thinkspace.page"])).toBe(false);
  });
});
