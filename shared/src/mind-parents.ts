/**
 * Where each node of a mind map hangs as it is drawn. In a file of its own, written in the part of TypeScript that
 * LemmaScript can check: the `//@` lines are its spec (docs/pdd-kit.md).
 */

/** each node's parent as drawn. `ids`: the nodes, in order; `named`: the parent each one names; `root`: the centre */
//@ requires isNode(ids, root)
// Every node leads up to the centre, so none is lost.
//@ ensures forall(i: nat, i < ids.length ==> leadsTo(\result, ids[i], root))
// Every node but the centre hangs from a node that is there, and the centre from none.
//@ ensures hung(ids, root, \result)
// A node keeps the parent it names, unless that one is not there or the node is in a loop.
//@ ensures kept(ids, named, root, \result)
// One that does not keep it hangs from the centre.
//@ ensures namedOrCentre(named, root, \result)
export function mindParents(ids: readonly string[], named: Map<string, string>, root: string): Map<string, string> {
  //@ type h nat
  //@ type j nat
  //@ type i nat
  const nodes = new Set<string>();
  for (let h = 0; h < ids.length; h++) {
    //@ invariant h <= ids.length
    //@ invariant holdsFirst(nodes, ids, h)
    //@ decreases ids.length - h
    nodes.add(ids[h]!);
  }
  const parents = new Map<string, string>();
  for (let j = 0; j < ids.length; j++) {
    //@ invariant j <= ids.length
    //@ invariant hungFirst(ids, named, root, parents, j)
    //@ decreases ids.length - j
    const id = ids[j]!;
    if (id !== root) {
      const p = named.get(id);
      let from = root;
      if (p !== undefined && nodes.has(p)) from = p;
      parents.set(id, from);
    }
  }
  // go up from each node to one already walked past; one walked past on this very way is in a loop, which is cut there
  const walk = new Map<string, number>();
  // (the centre is walked past from the start, on no node's way)
  walk.set(root, ids.length);
  for (let i = 0; i < ids.length; i++) {
    //@ invariant i <= ids.length
    //@ invariant drawn(ids, named, root, parents)
    //@ invariant walked(ids, root, parents, walk, i)
    //@ decreases ids.length - i
    let at = ids[i]!;
    while (!walk.has(at)) {
      //@ invariant onWay(ids, root, parents, walk, i, at)
      //@ decreases ids.length - walk.size
      walk.set(at, i);
      const up = parents.get(at);
      if (up !== undefined) at = up;
    }
    const by = walk.get(at);
    if (by !== undefined && by === i) parents.set(at, root);
  }
  return parents;
}
