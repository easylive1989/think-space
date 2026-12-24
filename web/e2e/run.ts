// Usage: npm run e2e -w web [-- <scenario> [<scenario>…]]
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { buildWeb, startHarness } from "./harness";

const only = process.argv.slice(2);
const dir = resolve(import.meta.dirname, "scenarios");
const names = readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => f.replace(/\.ts$/, ""))
  .filter((n) => only.length === 0 || only.includes(n)).sort();

// E2E_NO_BUILD=1 reuses web/dist (several runs at once, nothing in web/src changed)
if (!process.env.E2E_NO_BUILD) buildWeb();
let failed = 0;
for (const name of names) {
  // each scenario gets its own empty database, so they cannot see each other's spaces; a scenario that needs another
  // kind of site (no password, a quota) says so with `export const harness = { … }`
  const mod = await import(resolve(dir, `${name}.ts`));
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
  } finally {
    await h.close();
  }
}
process.exit(failed ? 1 : 0);
