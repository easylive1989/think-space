import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildTrialWorker } from "../scripts/build.mjs";
import { TRIAL_WORKER_PACKAGES } from "../src/worker-packages";

describe("what the trial's Service Worker carries", () => {
  it("is the list its licenses page credits", async () => {
    const { metafile } = await buildTrialWorker({ outDir: mkdtempSync(join(tmpdir(), "think-trial-sw-")), hosts: ["localhost"], release: "test" });
    const bundled = new Set<string>();
    for (const input of Object.keys(metafile.inputs)) {
      const found = input.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/);
      if (found) bundled.add(found[1]!);
    }
    expect([...bundled].sort()).toEqual([...TRIAL_WORKER_PACKAGES].sort());
  }, 60_000);
});
