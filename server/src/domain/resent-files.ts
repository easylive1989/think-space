/**
 * Which of a thread's earlier attachments go along with a new message. In a file of its own, written in the part of
 * TypeScript that LemmaScript can check: the `//@` lines are its spec (docs/pdd-kit.md).
 */

/** the files of a thread's earlier messages sent again with a new one, at most (a provider takes some 30 MB a request) */
export const AGENT_RESEND_FILES_MAX = 20;
export const AGENT_RESEND_BYTES_MAX = 20_000_000;

/** for each earlier file, whether it goes. `sizes`: their bytes, newest first; `count`, `bytes`: the new message's own */
// Every file has its answer.
//@ ensures \result.length === sizes.length
// A file goes exactly when it still fits after the new message's own and the newer ones that go.
//@ ensures forall(i: nat, i < sizes.length ==> (\result[i] === true <==> count + sentCount(\result, i) + 1 <= 20 && bytes + sentBytes(sizes, \result, i) + sizes[i] <= 20000000))
// When any goes, there are at most 20 files with the new message's own.
//@ ensures sentCount(\result, sizes.length) > 0 ==> count + sentCount(\result, sizes.length) <= 20
// When any goes, they come to at most 20,000,000 bytes with the new message's own.
//@ ensures sentCount(\result, sizes.length) > 0 ==> bytes + sentBytes(sizes, \result, sizes.length) <= 20000000
export function resentFiles(sizes: readonly number[], count: number, bytes: number): boolean[] {
  //@ type i nat
  const goes: boolean[] = [];
  let files = count;
  let total = bytes;
  for (let i = 0; i < sizes.length; i++) {
    //@ invariant i <= sizes.length
    //@ invariant goes.length === i
    //@ invariant picked(sizes, goes, count, bytes)
    //@ invariant files === count + sentCount(goes, i)
    //@ invariant total === bytes + sentBytes(sizes, goes, i)
    //@ invariant sentCount(goes, i) > 0 ==> files <= 20 && total <= 20000000
    //@ decreases sizes.length - i
    const size = sizes[i]!;
    const fits = files + 1 <= AGENT_RESEND_FILES_MAX && total + size <= AGENT_RESEND_BYTES_MAX;
    goes.push(fits);
    if (fits) {
      files = files + 1;
      total = total + size;
    }
  }
  return goes;
}
