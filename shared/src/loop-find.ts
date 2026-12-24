import type { LoopDiagram, LoopLinkData } from "./loop-diagram";

/**
 * A causal loop diagram's loops (docs/superpowers/specs/2026-11-26-loop-diagram-design.md 3): every elementary
 * circuit of its links (each variable met at most once), found by Johnson's algorithm, never kept. A loop with an even
 * number of − links reinforces (R, 增強), one with an odd number balances (B, 調節). They are numbered R1, R2… and B1,
 * B2… in one order: fewer variables first, then by the order its variables were made in.
 */

export type LoopKind = "R" | "B";
export const LOOP_KIND_NAMES: Record<LoopKind, string> = { R: "增強", B: "調節" };

export interface FoundLoop {
  /** its links' ids, sorted, joined by spaces: what a name given to it is kept by */
  key: string;
  /** R1, B2… */
  label: string;
  kind: LoopKind;
  /** its variables in the direction of its links, from the first made */
  nodes: string[];
  /** its links in the same order: nodes[i] → nodes[i + 1] (the last back to the first) */
  links: string[];
  /** how many of its links are − */
  minus: number;
}

/** at most this many loops are found (a diagram with many more is listed as far as this) */
export const LOOPS_MAX = 100;
/** and the search stops after this many steps, however many it found */
export const LOOPS_BUDGET = 200_000;

type Like = { id: string; kind?: string; text: string; data: unknown };

/** a loop's key: its links' ids sorted, joined by spaces */
export const loopKey = (links: readonly string[]) => [...links].sort().join(" ");

export function loopsOf<T extends Like>(d: LoopDiagram<T>, o: { max?: number; budget?: number } = {}): { loops: FoundLoop[]; more: boolean } {
  const max = o.max ?? LOOPS_MAX;
  let steps = o.budget ?? LOOPS_BUDGET;
  const n = d.nodes.length;
  const index = new Map(d.nodes.map((v, i) => [v.id, i]));
  /** each variable's links out: [to, link], in order */
  const adj: { to: number; link: T & { data: LoopLinkData } }[][] = d.nodes.map((v) =>
    (d.outOf.get(v.id) ?? []).map((l) => ({ to: index.get(l.data.to)!, link: l })));

  const found: { nodes: number[]; links: (T & { data: LoopLinkData })[] }[] = [];
  let more = false;

  // the strongly connected components, once (iterative Tarjan, linear: not charged to the search's steps). A loop whose
  // first variable is s lies in s's component among the variables from s on; the variables of the component before s
  // are left out, and any left in that cannot reach back to s are blocked for good by the search, as Johnson's are.
  const comp = new Array<number>(n).fill(-1);
  const members: number[][] = [];
  {
    const idx = new Array<number>(n).fill(-1);
    const low = new Array<number>(n).fill(0);
    const on = new Array<boolean>(n).fill(false);
    const stack: number[] = [];
    let counter = 0;
    for (let root = 0; root < n; root++) {
      if (idx[root] !== -1) continue;
      const work: { v: number; i: number }[] = [{ v: root, i: 0 }];
      idx[root] = low[root] = counter++;
      stack.push(root);
      on[root] = true;
      while (work.length) {
        const top = work[work.length - 1]!;
        const edges = adj[top.v]!;
        if (top.i < edges.length) {
          const w = edges[top.i++]!.to;
          if (idx[w] === -1) {
            idx[w] = low[w] = counter++;
            stack.push(w);
            on[w] = true;
            work.push({ v: w, i: 0 });
          } else if (on[w]) low[top.v] = Math.min(low[top.v]!, idx[w]!);
          continue;
        }
        work.pop();
        if (work.length) {
          const parent = work[work.length - 1]!.v;
          low[parent] = Math.min(low[parent]!, low[top.v]!);
        }
        if (low[top.v] === idx[top.v]) {
          const list: number[] = [];
          for (;;) {
            const w = stack.pop()!;
            on[w] = false;
            comp[w] = members.length;
            list.push(w);
            if (w === top.v) break;
          }
          members.push(list.sort((a, b) => a - b));
        }
      }
    }
  }
  /** the block the search from `s` keeps to: s's component from s on; null when that is s alone */
  const blockOf = (s: number): Set<number> | null => {
    const block = members[comp[s]!]!.filter((v) => v >= s);
    return block.length > 1 ? new Set(block) : null;
  };

  for (let s = 0; s < n && !more; s++) {
    const block = blockOf(s);
    if (!block) continue;
    const blocked = new Set<number>();
    const B = new Map<number, Set<number>>();
    const path: number[] = [s];
    const via: (T & { data: LoopLinkData })[] = [];
    const unblock = (u: number) => {
      const todo = [u];
      while (todo.length) {
        const x = todo.pop()!;
        if (!blocked.delete(x)) continue;
        const bs = B.get(x);
        if (bs) {
          B.delete(x);
          for (const w of bs) todo.push(w);
        }
      }
    };
    const circuit = (v: number): boolean => {
      let closed = false;
      blocked.add(v);
      for (const e of adj[v]!) {
        if (more) return closed;
        if (--steps < 0) {
          more = true;
          return closed;
        }
        const w = e.to;
        if (!block.has(w)) continue;
        if (w === s) {
          // one past the most listed: there are more (exactly the most is all of them)
          if (found.length >= max) {
            more = true;
            return closed;
          }
          found.push({ nodes: [...path], links: [...via, e.link] });
          closed = true;
        } else if (!blocked.has(w)) {
          path.push(w);
          via.push(e.link);
          if (circuit(w)) closed = true;
          path.pop();
          via.pop();
        }
      }
      if (closed) unblock(v);
      else {
        for (const e of adj[v]!) {
          if (!block.has(e.to)) continue;
          const bs = B.get(e.to) ?? new Set<number>();
          bs.add(v);
          B.set(e.to, bs);
        }
      }
      return closed;
    };
    circuit(s);
    if (steps < 0) more = true;
  }

  found.sort((a, b) => {
    if (a.nodes.length !== b.nodes.length) return a.nodes.length - b.nodes.length;
    for (let i = 0; i < a.nodes.length; i++) if (a.nodes[i] !== b.nodes[i]) return a.nodes[i]! - b.nodes[i]!;
    return 0;
  });
  const count = { R: 0, B: 0 };
  const loops = found.map((f): FoundLoop => {
    const minus = f.links.filter((l) => l.data.sign === "-").length;
    const kind: LoopKind = minus % 2 === 0 ? "R" : "B";
    return {
      key: loopKey(f.links.map((l) => l.id)), label: `${kind}${++count[kind]}`, kind,
      nodes: f.nodes.map((i) => d.nodes[i]!.id), links: f.links.map((l) => l.id), minus,
    };
  });
  return { loops, more };
}

/** the loops each link is on, in the order listed */
export function loopsByLink(loops: readonly FoundLoop[]): Map<string, FoundLoop[]> {
  const by = new Map<string, FoundLoop[]>();
  for (const loop of loops) for (const id of loop.links) {
    const list = by.get(id);
    if (list) list.push(loop);
    else by.set(id, [loop]);
  }
  return by;
}

