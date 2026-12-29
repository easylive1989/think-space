import { describe, expect, it } from "vitest";
import { mindDeclined } from "../src/mind-declined";

type Map_ = Record<string, string>;
const left = (was: Map_, next: Map_, declined: string[]) =>
  [...mindDeclined([...new Set([...Object.keys(was), ...Object.keys(next)])], new Map(Object.entries(was)), new Map(Object.entries(next)), declined)];
/** the map written: those left out as they were, the others as proposed */
const written = (was: Map_, next: Map_, out: string[]) => {
  const map = new Map<string, string>();
  for (const id of new Set([...Object.keys(was), ...Object.keys(next)])) {
    const parent = (out.includes(id) ? was : next)[id];
    if (parent !== undefined) map.set(id, parent);
  }
  return map;
};
/** every node goes up to the centre */
const isTree = (map: Map<string, string>) => [...map.keys()].every((id) => {
  let at = id;
  for (let i = 0; i <= map.size; i++) {
    const up = map.get(at);
    if (up === undefined) return false;
    if (up === "") return true;
    at = up;
  }
  return false;
});

describe("mindDeclined: what goes with the changes left out of a mind map's proposal", () => {
  it("leaves out another move when a ring goes through a node the proposal does not touch", () => {
    // r ─ a ─ b ─ c; proposed: c under r, a under c. Without c's move: a under c under b under a
    const was = { r: "", a: "r", b: "a", c: "b" };
    const next = { r: "", a: "c", b: "a", c: "r" };
    const out = left(was, next, ["c"]);
    expect(out).toEqual(expect.arrayContaining(["a", "c"]));
    expect(Object.fromEntries(written(was, next, out))).toEqual(was);
    expect(left(was, next, ["a"])).toEqual(["a"]);
    expect(left(was, next, [])).toEqual([]);
  });

  it("leaves out what would hang from a node not added, and keeps one something stays under", () => {
    expect(left({ r: "" }, { r: "", n: "r", k: "n", o: "r" }, ["n"]).sort()).toEqual(["k", "n"]);
    expect(left({ r: "", a: "r", b: "a" }, { r: "" }, ["b"]).sort()).toEqual(["a", "b"]);
    expect(left({ r: "", a: "r", b: "a" }, { r: "" }, ["a"])).toEqual(["a"]);
  });

  it("always leaves a map: every small proposal, every way of leaving some of it out", () => {
    const ids = ["a", "b", "c", "d"];
    let seed = 7;
    const pick = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) % n;
    const tree = () => {
      const t: Map_ = { r: "" };
      for (const id of [...ids].sort(() => pick(3) - 1)) if (pick(5)) t[id] = Object.keys(t)[pick(Object.keys(t).length)]!;
      return t;
    };
    let more = 0;
    for (let k = 0; k < 5000; k++) {
      const was = tree();
      const next = tree();
      const declined = ids.filter((id) => was[id] !== next[id] && pick(2));
      const out = left(was, next, declined);
      const map = written(was, next, out);
      if (!isTree(map) || !declined.every((id) => out.includes(id))) expect({ was, next, declined, out }).toBe("a map");
      if (isTree(written(was, next, declined))) expect(out).toEqual(declined);
      else more++;
    }
    expect(more).toBeGreaterThan(500);
  });

  it("stays quick on a long branch", () => {
    const was: Map_ = { n0: "" };
    const next: Map_ = { n0: "" };
    for (let i = 1; i < 2000; i++) next[`n${i}`] = `n${i - 1}`;
    const started = Date.now();
    expect(left(was, next, ["n1"])).toHaveLength(1999);
    expect(left(next, next, ["n1"])).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
