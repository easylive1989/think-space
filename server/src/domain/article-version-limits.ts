/**
 * Which of an article's past versions go (docs/superpowers/specs/2026-12-05-article-history-design.md). In a file of its
 * own, written in the part of TypeScript that LemmaScript can check: the `//@` lines are its spec (docs/pdd-kit.md).
 */

/** the most versions one article keeps */
export const MAX_VERSIONS = 30;
/** the bytes of the parts one article's versions keep, past which the oldest go */
export const MAX_VERSION_BYTES = 2_000_000;

export interface KeptVersion { id: string; parts: readonly number[] }

/** the bytes the first `count` versions keep: each part once, however many of them have it */
//@ requires count <= versions.length
//@ ensures \result === keptBytes(versions, sizes, count)
function bytesKept(versions: readonly KeptVersion[], sizes: Map<number, number>, count: number): number {
  //@ type count nat
  //@ type i nat
  //@ type j nat
  const seen = new Set<number>();
  let sum = 0;
  for (let i = 0; i < count; i++) {
    //@ invariant i <= count
    //@ invariant sawExactly(seen, partsRead(versions, i, 0))
    //@ invariant sum === sizeOfParts(sizes, partsRead(versions, i, 0))
    //@ decreases count - i
    const parts = versions[i]!.parts;
    for (let j = 0; j < parts.length; j++) {
      //@ invariant j <= parts.length
      //@ invariant sawExactly(seen, partsRead(versions, i, j))
      //@ invariant sum === sizeOfParts(sizes, partsRead(versions, i, j))
      //@ decreases parts.length - j
      const part = parts[j]!;
      if (!seen.has(part)) {
        seen.add(part);
        sum = sum + (sizes.get(part) ?? 0);
      }
    }
  }
  return sum;
}

/** the versions to drop, oldest first. `versions` newest first; `sizes` each part's bytes */
// The newest version always stays.
//@ ensures \result.length <= versions.length
//@ ensures versions.length > 0 ==> \result.length < versions.length
// The versions dropped are the oldest ones, listed oldest first.
//@ ensures forall(i: nat, forall(j: nat, i < \result.length && j < versions.length && i + j + 1 === versions.length ==> \result[i] === versions[j].id))
// At most 30 versions stay.
//@ ensures versions.length - \result.length <= 30
// The versions that stay keep at most 2,000,000 bytes, each part counted once, unless only the newest one stays.
//@ ensures versions.length - \result.length > 1 ==> keptBytes(versions, sizes, versions.length - \result.length) <= 2000000
// A version is dropped only when it and the newer ones are more than 30 or keep more than 2,000,000 bytes.
//@ ensures forall(k: nat, versions.length - \result.length < k && k <= versions.length ==> k > 30 || keptBytes(versions, sizes, k) > 2000000)
export function versionsToDrop(versions: readonly KeptVersion[], sizes: Map<number, number>): string[] {
  //@ type keep nat
  //@ type i nat
  let keep = versions.length;
  let bytes = bytesKept(versions, sizes, keep);
  while (keep > 1 && (keep > MAX_VERSIONS || bytes > MAX_VERSION_BYTES)) {
    //@ invariant keep <= versions.length
    //@ invariant versions.length > 0 ==> keep > 0
    //@ invariant bytes === keptBytes(versions, sizes, keep)
    //@ invariant forall(k: nat, keep < k && k <= versions.length ==> k > 30 || keptBytes(versions, sizes, k) > 2000000)
    //@ decreases keep
    keep = keep - 1;
    bytes = bytesKept(versions, sizes, keep);
  }
  let drop: string[] = [];
  for (let i = 0; i < versions.length; i++) {
    //@ invariant i <= versions.length
    //@ invariant i < keep ==> drop.length === 0
    //@ invariant i >= keep ==> drop.length + keep === i
    //@ invariant forall(a: nat, forall(b: nat, a < drop.length && b < i && a + b + 1 === i ==> drop[a] === versions[b].id))
    //@ decreases versions.length - i
    if (i >= keep) drop = [versions[i]!.id, ...drop];
  }
  return drop;
}
