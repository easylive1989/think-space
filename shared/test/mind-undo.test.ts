import { describe, expect, it } from "vitest";
import { mindUndoKept } from "../src/mind-undo";

type Parents = Record<string, string>;
const kept = (now: Parents, back: Parents, deletes: string[] = []) =>
  [...mindUndoKept([...new Set([...Object.keys(now), ...Object.keys(back)])], new Map(Object.entries(now)), new Map(Object.entries(back)), new Set(deletes))].sort();

describe("mindUndoKept: what an undo on a mind map leaves as it is", () => {
  it("leaves nothing when all of it can be undone", () => {
    expect(kept({ r: "", a: "r", n: "r" }, { a: "n0", n0: "r" }, ["n"])).toEqual([]);
  });

  it("a node to delete stays with one under it that stays, and so on up", () => {
    expect(kept({ r: "", n: "r", m: "n", mine: "m", o: "r" }, {}, ["n", "m", "o"])).toEqual(["m", "n"]);
  });

  it("cuts a loop at a node that is on the board, never at one that is gone: that one always comes back", () => {
    // r ─ p ─ d ─ c. The agent moved c under r and deleted d; the owner then moved p under c
    const now = { r: "", p: "c", c: "r" };
    expect(kept(now, { d: "p", c: "d" })).toEqual(["c"]);
    expect(kept(now, { c: "d", d: "p" })).toEqual(["c"]);
  });

  it("always makes a map again: every small one", () => {
    let seed = 5;
    const pick = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) % n;
    const ids = ["a", "b", "c", "d", "e"];
    const tree = () => {
      const t: Parents = { r: "" };
      for (const id of [...ids].sort(() => pick(3) - 1)) if (pick(5)) t[id] = Object.keys(t)[pick(Object.keys(t).length)]!;
      return t;
    };
    let some = 0;
    for (let k = 0; k < 5000; k++) {
      const now = tree(), was = tree();
      const back: Parents = {};
      const deletes: string[] = [];
      for (const id of ids) {
        if (was[id] !== undefined && pick(2)) back[id] = was[id]!;
        else if (now[id] !== undefined && pick(2)) deletes.push(id);
      }
      const out = kept(now, back, deletes);
      if (out.length) some++;
      const after: Parents = {};
      for (const id of new Set([...Object.keys(now), ...Object.keys(back)])) {
        if (deletes.includes(id) && !out.includes(id)) continue;
        const parent = back[id] !== undefined && !out.includes(id) ? back[id] : now[id];
        if (parent !== undefined) after[id] = parent;
      }
      for (const id of Object.keys(after)) {
        let at: string | undefined = id;
        for (let i = 0; at !== undefined && at !== ""; i++) {
          if (i > 10) throw new Error(`a loop at ${id}: ${JSON.stringify({ now, back, deletes, out })}`);
          at = after[at];
        }
        expect(deletes.includes(after[id]!) && after[after[id]!] === undefined && now[after[id]!] !== undefined).toBe(false);
      }
      for (const id of Object.keys(back)) if (now[id] === undefined) expect(out).not.toContain(id);
    }
    expect(some).toBeGreaterThan(100);
  });
});
