import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ALONE, jobsFor, runAll } from "../e2e/schedule";

/** runs a schedule with scenarios that end when told; `log` is what started and ended, in order */
function harness(names: string[], jobs: number, sizes: Record<string, number> = {}) {
  const log: string[] = [];
  const slots: Record<string, number> = {};
  const ends = new Map<string, (ok: boolean) => void>();
  const done = runAll(names, {
    jobs, sizeOf: (n) => sizes[n] ?? 0,
    run: (name, slot) => {
      log.push(`+${name}`);
      slots[name] = slot;
      return new Promise<boolean>((ok) => ends.set(name, ok));
    },
  });
  const end = async (name: string, ok = true) => {
    log.push(`-${name}`);
    ends.get(name)!(ok);
    await new Promise((r) => setTimeout(r, 0));
  };
  return { log, slots, end, done };
}

describe("how many e2e scenarios run at a time", () => {
  it("is one for each CPU, up to eight", () => {
    expect([1, 2, 4, 8, 16].map((cpus) => jobsFor([], cpus))).toEqual([1, 2, 4, 8, 8]);
  });
  it("is what --jobs says", () => {
    expect(jobsFor(["canvas", "--jobs=1"], 4)).toBe(1);
    expect(jobsFor(["--jobs=12"], 4)).toBe(12);
    for (const jobs of ["0", "x", "1.5", "-2"]) expect(() => jobsFor([`--jobs=${jobs}`], 4)).toThrow("--jobs");
  });
});

describe("the order e2e scenarios run in", () => {
  it("starts the longest first, and the next as soon as one ends", async () => {
    const h = harness(["a", "b", "c", "d"], 2, { a: 1, b: 9, c: 5, d: 3 });
    expect(h.log).toEqual(["+b", "+c"]);
    await h.end("c");
    expect(h.log).toEqual(["+b", "+c", "-c", "+d"]);
    // d has the place c left: no two running at once share one
    expect(h.slots.d).toBe(h.slots.c);
    expect(h.slots.d).not.toBe(h.slots.b);
    await h.end("b");
    await h.end("d");
    await h.end("a");
    expect(await h.done).toEqual([]);
  });
  it("measures alone, after every other has ended", async () => {
    const h = harness(["a", "perf", "b"], 4, { perf: 100 });
    expect(h.log).toEqual(["+a", "+b"]);
    await h.end("a");
    expect(h.log).not.toContain("+perf");
    await h.end("b");
    expect(h.log.at(-1)).toBe("+perf");
    await h.end("perf");
    expect(await h.done).toEqual([]);
  });
  it("goes on after a failure, and tells which failed", async () => {
    const h = harness(["a", "b", "perf"], 1);
    await h.end("a", false);
    await h.end("b");
    await h.end("perf", false);
    expect(await h.done).toEqual(["a", "perf"]);
  });
  it("names only scenarios there are as ones to run alone", () => {
    const files = readdirSync(resolve(import.meta.dirname, "../e2e/scenarios"));
    for (const name of ALONE) expect(files).toContain(`${name}.ts`);
  });
});
