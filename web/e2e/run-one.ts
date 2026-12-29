// One scenario in a process of its own, started by run.ts: tsx e2e/run-one.ts <scenario>. Prints its PASS or FAIL.
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { startHarness } from "./harness";
import { TOLD_FAILURE } from "./schedule";

const name = process.argv[2]!;
// what a failed scenario leaves to look at: <scenario>/ until it is run again
const evidence = resolve(import.meta.dirname, "failures", name);
rmSync(evidence, { recursive: true, force: true });

const began = Date.now();
const took = () => `(${((Date.now() - began) / 1000).toFixed(1)} s)`;
let code = 0;
// each scenario gets its own empty database, so they cannot see each other's spaces; a scenario that needs another
// kind of site (no password, a quota) says so with `export const harness = { … }`
const mod = await import(resolve(import.meta.dirname, "scenarios", `${name}.ts`));
const h = await startHarness(mod.harness ?? {});
try {
  // a hung scenario fails instead of blocking the whole run (after 5 minutes, or what the scenario says it needs)
  const limit: number = typeof mod.timeoutMs === "number" ? mod.timeoutMs : 300_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    mod.run(h),
    new Promise((_, fail) => { timer = setTimeout(() => fail(new Error(`scenario timed out after ${limit / 60_000} minutes`)), limit); }),
  ]).finally(() => clearTimeout(timer));
  console.log(`PASS ${name} ${took()}`);
} catch (err) {
  code = TOLD_FAILURE;
  console.log(`FAIL ${name} ${took()}: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
  // (never in the way of the failure itself)
  await h.saveEvidence(evidence).then(
    () => console.log(`  screenshots and the server's output: ${evidence}`),
    (e) => console.log(`  could not save the screenshots and the server's output: ${e}`),
  );
} finally {
  await h.close();
}
// (a scenario may leave something open; what it printed is all out first)
process.stdout.write("", () => process.exit(code));
