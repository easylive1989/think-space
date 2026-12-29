/** scenarios that measure how fast the site is: each runs with nothing beside it */
export const ALONE: readonly string[] = ["perf"];

/** a scenario keeps about one CPU busy (its browser, server and preview together); more at once than CPUs makes them time out */
const MOST = 8;

/** how many scenarios run at a time: `--jobs=2`, or one for each CPU */
export function jobsFor(args: readonly string[], cpus: number): number {
  const asked = args.find((a) => a.startsWith("--jobs="))?.slice("--jobs=".length);
  if (asked === undefined) return Math.max(1, Math.min(cpus, MOST));
  if (!/^[1-9]\d*$/.test(asked)) throw new Error(`--jobs=${asked}: it should be like 4`);
  return Number(asked);
}

/**
 * Runs the scenarios, `jobs` at a time, and gives the names of those that failed. The longest start first, so the run does
 * not end waiting for one of them; how long one takes is guessed from its size (the order comes out as good as measured
 * times gave). `slot` is a number below `jobs` that no other scenario running meanwhile has.
 */
export async function runAll(names: readonly string[], opts: {
  jobs: number;
  sizeOf(name: string): number;
  /** true when it passed */
  run(name: string, slot: number): Promise<boolean>;
}): Promise<string[]> {
  const failed: string[] = [];
  const together = names.filter((n) => !ALONE.includes(n)).sort((a, b) => opts.sizeOf(b) - opts.sizeOf(a));
  const next = async (slot: number): Promise<void> => {
    for (let name = together.shift(); name !== undefined; name = together.shift()) {
      if (!(await opts.run(name, slot))) failed.push(name);
    }
  };
  await Promise.all(Array.from({ length: opts.jobs }, (_, slot) => next(slot)));
  for (const name of names.filter((n) => ALONE.includes(n))) if (!(await opts.run(name, 0))) failed.push(name);
  return failed;
}

/** run-one.ts ends so after a failure it has printed itself; with any other code but 0 it broke before it could */
export const TOLD_FAILURE = 3;
