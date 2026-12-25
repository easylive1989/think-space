/**
 * Whether a folder may go under another: never into itself or below itself. In a file of its own, written in the part
 * of TypeScript that LemmaScript can check: the `//@` lines are its spec (docs/pdd-kit.md).
 */

/** true when folder `id` put under `parentId` would be inside itself. `parents`: the folder each folder is in */
// Says yes exactly when the new parent is the folder itself or somewhere below it.
//@ ensures \result === true <==> isAbove(parents, parentId, id)
// A move it lets through never makes a loop in a tree without one.
//@ ensures \result === false && noLoop(parents) ==> noLoop(moved(parents, id, parentId))
// A move it stops would have made one.
//@ ensures \result === true ==> !noLoop(moved(parents, id, parentId))
export function wouldLoop(id: string, parentId: string, parents: Map<string, string>): boolean {
  //@ type steps nat
  let at = parentId;
  let pastTop = false;
  let steps = 0;
  // a tree already broken (a loop somewhere above) ends too: no way up is longer than there are folders inside others
  while (!pastTop && at !== id && steps < parents.size) {
    //@ invariant steps <= parents.size
    //@ invariant climbed(pastTop, at, parents, parentId, steps)
    //@ invariant notBefore(parents, parentId, id, steps)
    //@ decreases parents.size - steps
    const above = parents.get(at);
    if (above === undefined) pastTop = true;
    else at = above;
    steps = steps + 1;
  }
  return !pastTop && at === id;
}
