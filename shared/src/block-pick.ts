/**
 * Where two lists of blocks differ, and the old list with only some of those places as in the new one. In a file of its
 * own, written in the part of TypeScript that LemmaScript can check: the `//@` lines are its spec (docs/pdd-kit.md).
 */

/** a run that differs: from the old block `at` on, `removed` old ones become the next `added` new ones */
export interface BlockRun {
  at: number; //@ type nat
  removed: number; //@ type nat
  added: number; //@ type nat
}

/**
 * the runs that differ, walking both lists from the start. `steps` says how: 0 for a block kept in both, 1 for an old one
 * that goes, 2 for a new one that comes. A block is only taken for kept when it is the same in both, so the runs are
 * right whatever `steps` says
 */
// Taken in order, the runs make the new blocks of the old ones, and between them both have the same blocks.
//@ ensures isDiff(a, b, \result)
export function blockRuns(a: readonly string[], b: readonly string[], steps: readonly number[]): BlockRun[] {
  //@ type at nat
  //@ type from nat
  //@ type i nat
  //@ type j nat
  //@ type s nat
  const runs: BlockRun[] = [];
  // the run being read is from `at` and `from` up to `i` and `j`
  let at = 0;
  let from = 0;
  let i = 0;
  let j = 0;
  for (let s = 0; s < steps.length; s++) {
    //@ invariant s <= steps.length
    //@ invariant at <= i && i <= a.length
    //@ invariant from <= j && j <= b.length
    //@ invariant diffTo(a, b, runs, at, from)
    //@ decreases steps.length - s
    if (steps[s]! === 0 && i < a.length && j < b.length && a[i]! === b[j]!) {
      if (i > at || j > from) runs.push({ at: at, removed: i - at, added: j - from });
      i = i + 1;
      j = j + 1;
      at = i;
      from = j;
    } else if (steps[s]! === 1 && i < a.length) i = i + 1;
    else if (steps[s]! === 2 && j < b.length) j = j + 1;
  }
  if (a.length > at || b.length > from) runs.push({ at: at, removed: a.length - at, added: b.length - from });
  return runs;
}

/** the old blocks, with the runs in `picked` (by their place in `runs`) as in the new ones */
//@ requires fits(a, b, runs)
// A picked run is the new blocks, one that is not is the old ones, and the blocks between them stay.
//@ ensures \result === woven(a, b, runs, picked)
// With none picked it is the old blocks.
//@ ensures nonePicked(runs, picked) ==> \result === a
// With all of them picked it is the new ones.
//@ ensures isDiff(a, b, runs) && allPicked(runs, picked) ==> \result === b
export function pickBlocks(a: readonly string[], b: readonly string[], runs: readonly BlockRun[], picked: Set<number>): string[] {
  //@ type k nat
  //@ type i nat
  //@ type j nat
  //@ type gone nat
  //@ type come nat
  const out: string[] = [];
  let i = 0;
  let j = 0;
  for (let k = 0; k < runs.length; k++) {
    //@ invariant k <= runs.length
    //@ invariant wovenTo(a, b, runs, picked, k, i, j, out)
    //@ decreases runs.length - k
    const run = runs[k]!;
    const take = picked.has(k);
    while (i < run.at && i < a.length) {
      //@ invariant wovenTo(a, b, runs, picked, k, i, j, out)
      //@ decreases a.length - i
      out.push(a[i]!);
      i = i + 1;
      j = j + 1;
    }
    let gone = 0;
    while (gone < run.removed && i < a.length) {
      //@ invariant wovenIn(a, b, runs, picked, k, i, j, gone, 0, out)
      //@ decreases a.length - i
      if (!take) out.push(a[i]!);
      i = i + 1;
      gone = gone + 1;
    }
    let come = 0;
    while (come < run.added && j < b.length) {
      //@ invariant wovenIn(a, b, runs, picked, k, i, j, run.removed, come, out)
      //@ decreases b.length - j
      if (take) out.push(b[j]!);
      j = j + 1;
      come = come + 1;
    }
  }
  while (i < a.length) {
    //@ invariant wovenTo(a, b, runs, picked, runs.length, i, j, out)
    //@ decreases a.length - i
    out.push(a[i]!);
    i = i + 1;
    j = j + 1;
  }
  return out;
}
