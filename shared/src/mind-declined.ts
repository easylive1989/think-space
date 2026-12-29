/**
 * What else is left out of a mind map's proposal with the changes the owner leaves out, so that what is written is still
 * a map. In a file of its own, written in the part of TypeScript that LemmaScript can check: the `//@` lines are its spec
 * (docs/pdd-kit.md).
 */

/**
 * the nodes to leave as the board has them, when the owner leaves out `declined`. `was`: each node's parent on the board
 * ("" for the centre); `next`: with every change made; `nodes`: every node of either
 */
//@ requires holdsAll(nodes, was, next)
// What the owner leaves out stays left out.
//@ ensures forall(i: nat, i < declined.length ==> \result.has(declined[i]))
// The map written has no loop, when the board has none.
//@ ensures noLoop(was) ==> noRing(was, next, \result)
// No node of the map written hangs from one that is not there, when none on the board does.
//@ ensures whole(was) ==> wholeWithout(was, next, \result)
// When what the owner leaves out makes neither, nothing else is left out.
//@ ensures noRing(was, next, asSet(declined)) && wholeWithout(was, next, asSet(declined)) ==> onlyThese(declined, \result)
export function mindDeclined(nodes: readonly string[], was: Map<string, string>, next: Map<string, string>, declined: readonly string[]): Set<string> {
  //@ type k nat
  //@ type i nat
  //@ type toLook nat
  //@ type steps nat
  const out = new Set<string>();
  for (let k = 0; k < declined.length; k++) {
    //@ invariant k <= declined.length
    //@ invariant firstOf(declined, out, k)
    //@ decreases declined.length - k
    out.add(declined[k]!);
  }
  // round and round the nodes, until each was looked at since the last one left out
  let i = 0;
  let toLook = nodes.length;
  while (toLook > 0 && i < nodes.length) {
    //@ invariant toLook <= nodes.length
    //@ invariant i < nodes.length || nodes.length === 0
    //@ invariant leftOut(was, next, declined, out)
    //@ invariant looked(nodes, was, next, out, i, toLook)
    //@ decreases toSettle(nodes, out, toLook)
    const x = nodes[i]!;
    const kept = out.has(x);
    const up = kept ? was.get(x) : next.get(x);
    let also = x;
    let leaves = false;
    if (up !== undefined) {
      const there = up === "" || (out.has(up) ? was.has(up) : next.has(up));
      if (!there) {
        // it hangs from one that is not there: one that stays as it is keeps that one too, any other stays as it is
        if (kept) also = up;
        leaves = !kept || was.has(up);
      } else if (!kept) {
        // it may be on a ring: the way up from it comes back to it
        let at = x;
        let pastTop = false;
        let steps = 0;
        while (!pastTop && !leaves && steps < nodes.length) {
          //@ invariant steps <= nodes.length
          //@ invariant wentUp(was, next, out, x, at, pastTop, leaves, steps)
          //@ decreases nodes.length - steps
          const above = out.has(at) ? was.get(at) : next.get(at);
          if (above === undefined) pastTop = true;
          else {
            at = above;
            leaves = above === x;
          }
          steps = steps + 1;
        }
      }
    }
    if (leaves) {
      out.add(also);
      toLook = nodes.length;
    } else toLook = toLook - 1;
    i = i + 1;
    if (i === nodes.length) i = 0;
  }
  return out;
}
