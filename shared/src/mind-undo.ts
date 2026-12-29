/**
 * What an undo on a mind map leaves as it is now, so that what it makes is still a map. In a file of its own, written in
 * the part of TypeScript that LemmaScript can check: the `//@` lines are its spec (docs/pdd-kit.md).
 */

/**
 * the nodes to leave as they are. `now`: each node's parent on the board ("" for the centre); `back`: that of each node
 * the undo puts back; `deletes`: those it deletes; `nodes`: every node of `now` or `back`
 */
//@ requires holdsEvery(nodes, now, back)
//@ requires apart(deletes, back)
// The map the undo makes has no loop, when the board has none.
//@ ensures loopless(now) ==> ringless(now, back, \result)
// No node that stays hangs from one the undo deletes.
//@ ensures noneHangs(now, back, deletes, \result)
// A node that is gone from the board is always put back, unless the board or what is put back was no map already.
//@ ensures rooted(now) && loopless(back) ==> goneComeBack(now, back, \result)
// When putting all of them back makes no loop, all of them are.
//@ ensures ringless(now, back, noneKept()) ==> allComeBack(back, \result)
// A node the undo would delete is only left for one under it that stays.
//@ ensures onlyForOthers(now, back, deletes, \result)
export function mindUndoKept(nodes: readonly string[], now: Map<string, string>, back: Map<string, string>, deletes: Set<string>): Set<string> {
  //@ type i nat
  //@ type toLook nat
  //@ type steps nat
  //@ type j nat
  //@ type toPass nat
  const out = new Set<string>();
  // a loop: one put back on it stays where it is now, one that is on the board if there is such a one. Round and round
  // the nodes, until each was looked at since the last one left
  let i = 0;
  let toLook = nodes.length;
  while (toLook > 0 && i < nodes.length) {
    //@ invariant toLook <= nodes.length
    //@ invariant i < nodes.length || nodes.length === 0
    //@ invariant ringsCut(now, back, out)
    //@ invariant seenRings(nodes, now, back, out, i, toLook)
    //@ decreases toSettleUndo(nodes, out, toLook)
    const x = nodes[i]!;
    let stays = x;
    let looped = false;
    if (back.has(x) && !out.has(x)) {
      let at = x;
      let pastTop = false;
      let steps = 0;
      while (!pastTop && !looped && steps < nodes.length) {
        //@ invariant steps <= nodes.length
        //@ invariant climbed(now, back, out, x, at, pastTop, looped, steps)
        //@ invariant bestOf(now, back, out, x, stays, steps)
        //@ decreases nodes.length - steps
        const above = back.has(at) && !out.has(at) ? back.get(at) : now.get(at);
        if (!now.has(stays) && now.has(at) && back.has(at) && !out.has(at)) stays = at;
        if (above === undefined) pastTop = true;
        else {
          at = above;
          looped = above === x;
        }
        steps = steps + 1;
      }
    }
    if (looped) {
      out.add(stays);
      toLook = nodes.length;
    } else toLook = toLook - 1;
    i = i + 1;
    if (i === nodes.length) i = 0;
  }
  // a node to delete with one under it that stays (put there since, or changed since) stays too, and so on up
  let j = 0;
  let toPass = nodes.length;
  while (toPass > 0 && j < nodes.length) {
    //@ invariant toPass <= nodes.length
    //@ invariant j < nodes.length || nodes.length === 0
    //@ invariant ringsDone(now, back, out)
    //@ invariant onlyForOthers(now, back, deletes, out)
    //@ invariant seenHanging(nodes, now, back, deletes, out, j, toPass)
    //@ decreases toSettleUndo(nodes, out, toPass)
    const y = nodes[j]!;
    const over = back.has(y) && !out.has(y) ? back.get(y) : now.get(y);
    toPass = toPass - 1;
    if (over !== undefined) {
      const goes = deletes.has(y) && !out.has(y);
      if (!goes && now.has(over) && deletes.has(over) && !out.has(over)) {
        out.add(over);
        toPass = nodes.length;
      }
    }
    j = j + 1;
    if (j === nodes.length) j = 0;
  }
  return out;
}
