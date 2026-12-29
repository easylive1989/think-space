// Usage: npm run e2e -w web [-- <scenario> [<scenario>…]] [--skip=<scenario>,…] [--shard=1/4] [--jobs=1]
import { fork } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { availableParallelism } from "node:os";
import { resolve } from "node:path";
import { buildWeb } from "./harness";
import { jobsFor, runAll, TOLD_FAILURE } from "./schedule";
import { selectScenarios } from "./select";

const args = process.argv.slice(2);
const dir = resolve(import.meta.dirname, "scenarios");
const names = selectScenarios(readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => f.replace(/\.ts$/, "")), args);
const jobs = Math.min(jobsFor(args, availableParallelism()), Math.max(1, names.length));

/** a scenario in a process of its own; with others beside it, what it prints is shown at its end, all together */
function runOne(name: string, slot: number): Promise<boolean> {
  return new Promise((done) => {
    const child = fork(resolve(import.meta.dirname, "run-one.ts"), [name], {
      env: { ...process.env, E2E_SLOT: String(slot) },
      stdio: jobs === 1 ? "inherit" : ["ignore", "pipe", "pipe", "ipc"],
    });
    const said: Buffer[] = [];
    child.stdout?.on("data", (d: Buffer) => said.push(d));
    child.stderr?.on("data", (d: Buffer) => said.push(d));
    child.on("close", (code, signal) => {
      process.stdout.write(Buffer.concat(said));
      if (code !== 0 && code !== TOLD_FAILURE) console.log(`FAIL ${name}: it broke off (${signal ?? `exit code ${code}`})`);
      done(code === 0);
    });
  });
}

// E2E_NO_BUILD=1 reuses web/dist (several runs at once, nothing in web/src changed)
if (!process.env.E2E_NO_BUILD) buildWeb();
const began = Date.now();
const failed = await runAll(names, { jobs, sizeOf: (name) => statSync(resolve(dir, `${name}.ts`)).size, run: runOne });
const seconds = Math.round((Date.now() - began) / 1000);
console.log(`${names.length - failed.length} of ${names.length} passed in ${Math.floor(seconds / 60)} min ${seconds % 60} s, ${jobs} at a time`
  + (failed.length ? `; failed: ${failed.join(", ")}` : ""));
process.exit(failed.length ? 1 : 0);
