/**
 * Which elements of a save are written, and as which version. In a file of its own, written in the part of TypeScript
 * that LemmaScript can check: the `//@` lines are its spec (docs/pdd-kit.md).
 */

/** the server's copy changed after the version the writer based its change on */
//@ ensures \result === true <==> outOfDate(stored, base, checked, id)
function outdated(id: string, stored: Map<string, number>, base: Map<string, number>, checked: boolean): boolean {
  const now = stored.get(id);
  if (!checked || now === undefined) return false;
  const from = base.get(id);
  if (from === undefined) return true;
  return from !== now;
}

/**
 * for each of `ids` (the first `upserts` are written, the rest deleted), one after another: the version it is written
 * as, 0 when there is nothing to write, -1 when it is refused. `stored`: the version of each element the space has,
 * deleted ones (`gone`) too; `base`: the version each change was made on, looked at only when `checked`
 */
//@ requires upserts <= ids.length
//@ requires notNegative(stored)
//@ ensures \result.length === ids.length
//@ ensures forall(i: nat, i < ids.length ==> \result[i] >= -1)
// A change made on another version than the server has is refused, and no other is.
//@ ensures forall(i: nat, i < ids.length ==> (\result[i] === -1 <==> outOfDate(stored, base, checked, ids[i])))
// With atomic, one refused and nothing is written.
//@ ensures forall(i: nat, i < ids.length ==> (atomic && someOutOfDate(stored, base, checked, ids) ==> \result[i] <= 0))
// A write moves its element's version on by exactly one.
//@ ensures forall(i: nat, i < ids.length ==> (\result[i] > 0 ==> \result[i] === versionBefore(stored, ids, \result, i) + 1))
// Whatever is not refused is written, but with atomic when another is.
//@ ensures forall(i: nat, i < upserts ==> (!outOfDate(stored, base, checked, ids[i]) && !(atomic && someOutOfDate(stored, base, checked, ids)) ==> \result[i] > 0))
// So is a delete, when there is something to delete.
//@ ensures forall(i: nat, upserts <= i && i < ids.length ==> (!outOfDate(stored, base, checked, ids[i]) && !(atomic && someOutOfDate(stored, base, checked, ids)) ==> (\result[i] > 0 <==> liveBefore(stored, gone, upserts, ids, \result, i))))
export function saveVersions(ids: readonly string[], upserts: number, stored: Map<string, number>, gone: Set<string>, base: Map<string, number>, checked: boolean, atomic: boolean): number[] {
  //@ type upserts nat
  //@ type h nat
  //@ type i nat
  let refused = false;
  for (let h = 0; h < ids.length; h++) {
    //@ invariant h <= ids.length
    //@ invariant refused === true <==> outOfDateIn(stored, base, checked, ids, h)
    //@ decreases ids.length - h
    const one = outdated(ids[h]!, stored, base, checked);
    if (one) refused = true;
  }
  const nothing = atomic && refused;
  const answers: number[] = [];
  // what this save has written so far, which its later writes see
  const wrote = new Map<string, number>();
  const alive = new Map<string, boolean>();
  for (let i = 0; i < ids.length; i++) {
    //@ invariant i <= ids.length
    //@ invariant answers.length === i
    //@ invariant answered(stored, gone, base, checked, nothing, upserts, ids, answers)
    //@ invariant remembers(upserts, ids, answers, wrote, alive)
    //@ decreases ids.length - i
    const id = ids[i]!;
    const old = outdated(id, stored, base, checked);
    const had = stored.get(id) ?? 0;
    const version = wrote.get(id) ?? had;
    const there = stored.has(id) && !gone.has(id);
    const live = alive.get(id) ?? there;
    let answer = 0;
    if (old) answer = -1;
    else if (!nothing && (i < upserts || live)) {
      answer = version + 1;
      wrote.set(id, answer);
      alive.set(id, i < upserts);
    }
    answers.push(answer);
  }
  return answers;
}
