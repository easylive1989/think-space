import { describe, expect, it } from "vitest";
import { blockRuns, pickBlocks } from "../src/block-pick";

const pick = (a: string, b: string, steps: number[], picked: number[]) =>
  pickBlocks([...a], [...b], blockRuns([...a], [...b], steps), new Set(picked)).join("");

describe("blockRuns and pickBlocks: only some of what differs between two lists of blocks", () => {
  // a b c d → a X c d Y: b becomes X, Y comes at the end
  const steps = [0, 1, 2, 0, 0, 2];

  it("finds the runs that differ", () => {
    expect(blockRuns([..."abcd"], [..."aXcdY"], steps)).toEqual([{ at: 1, removed: 1, added: 1 }, { at: 4, removed: 0, added: 1 }]);
    expect(blockRuns([..."ab"], [..."ab"], [0, 0])).toEqual([]);
  });

  it("puts in the picked ones and leaves the rest", () => {
    expect(pick("abcd", "aXcdY", steps, [])).toBe("abcd");
    expect(pick("abcd", "aXcdY", steps, [0])).toBe("aXcd");
    expect(pick("abcd", "aXcdY", steps, [1])).toBe("abcdY");
    expect(pick("abcd", "aXcdY", steps, [0, 1])).toBe("aXcdY");
  });

  it("is right whatever the steps say: a block is never taken for kept when it is not the same", () => {
    let seed = 11;
    const next = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) % n;
    const word = () => Array.from({ length: next(6) }, () => "abc"[next(3)]!).join("");
    for (let k = 0; k < 3000; k++) {
      const a = word(), b = word();
      const any = Array.from({ length: next(12) }, () => next(4));
      const all = blockRuns([...a], [...b], any).map((_, i) => i);
      expect(pick(a, b, any, all)).toBe(b);
      expect(pick(a, b, any, [])).toBe(a);
    }
  });
});
