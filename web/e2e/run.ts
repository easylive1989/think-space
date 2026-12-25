// Usage: npm run e2e -w web [-- <scenario> [<scenario>…]] [--skip=<scenario>,…] [--shard=1/4]
import { readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { selectScenarios } from "./select";
import { buildWeb, startHarness } from "./harness";

const dir = resolve(import.meta.dirname, "scenarios");
// what a failed scenario leaves to look at: <scenario>/ until it is run again
const failures = resolve(import.meta.dirname, "failures");
const names = selectScenarios(readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => f.replace(/\.ts$/, "")), process.argv.slice(2));

// E2E_NO_BUILD=1 reuses web/dist (several runs at once, nothing in web/src changed)
if (!process.env.E2E_NO_BUILD) buildWeb();
let failed = 0;
for (const name of names) {
  // each scenario gets its own empty database, so they cannot see each other's spaces; a scenario that needs another
  // kind of site (no password, a quota) says so with `export const harness = { … }`
  const mod = await import(resolve(dir, `${name}.ts`));
  const evidence = resolve(failures, name);
  rmSync(evidence, { recursive: true, force: true });
  const h = await startHarness(mod.harness ?? {});
  try {
    // a hung scenario fails instead of blocking the whole run (after 5 minutes, or what the scenario says it needs)
    const limit: number = typeof mod.timeoutMs === "number" ? mod.timeoutMs : 300_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      mod.run(h),
      new Promise((_, fail) => { timer = setTimeout(() => fail(new Error(`scenario timed out after ${limit / 60_000} minutes`)), limit); }),
    ]).finally(() => clearTimeout(timer));
    console.log(`PASS ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name}: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    // (never in the way of the failure itself)
    await h.saveEvidence(evidence).then(
      () => console.log(`  screenshots and the server's output: ${evidence}`),
      (e) => console.log(`  could not save the screenshots and the server's output: ${e}`),
    );
  } finally {
    await h.close();
  }
}
process.exit(failed ? 1 : 0);
