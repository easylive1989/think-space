import type { MindNode, MindTree } from "@think/shared";
import type { MindLayout, Placed } from "./layout";
import { isUnder } from "./tree-ops";

/** where dragged branches would go: under a node as its last child, or between two siblings (with a line to show it) */
export type Drop =
  | { kind: "child"; parent: string }
  | { kind: "between"; parent: string; before: string | null; line: { x: number; y: number; w: number } };

/** how near a gap between two nodes a pointer must be to drop there */
const REACH = 24;

/**
 * Where a drop at `p` (map coordinates) puts the dragged branches: on a node's middle, under it; on its top or bottom
 * quarter, or in the gap beside it, just above or below it among its siblings. Never on a dragged branch.
 */
export function dropTarget(layout: MindLayout, tree: MindTree<MindNode>, dragged: readonly string[], p: { x: number; y: number }): Drop | null {
  const excluded = (id: string) => dragged.some((d) => isUnder(tree, id, d));
  const candidates = [...layout.nodes.values()].filter((n) => !excluded(n.id));
  const on = candidates.find((n) => p.x >= n.x && p.x <= n.x + n.w && p.y >= n.y && p.y <= n.y + n.h);
  if (on) {
    if (on.depth === 0) return { kind: "child", parent: on.id };
    const rel = (p.y - on.y) / (on.h || 1);
    if (rel < 0.25) return beside(tree, dragged, on, "above");
    if (rel > 0.75) return beside(tree, dragged, on, "below");
    return { kind: "child", parent: on.id };
  }
  let best: { n: Placed; d: number } | null = null;
  for (const n of candidates) {
    if (n.depth === 0 || p.x < n.x - 8 || p.x > n.x + n.w + 8) continue;
    const d = p.y < n.y ? n.y - p.y : p.y - (n.y + n.h);
    if (d <= REACH && (!best || d < best.d)) best = { n, d };
  }
  if (!best) return null;
  return beside(tree, dragged, best.n, p.y < best.n.y + best.n.h / 2 ? "above" : "below");
}

function beside(tree: MindTree<MindNode>, dragged: readonly string[], n: Placed, where: "above" | "below"): Drop | null {
  const parent = tree.parentOf.get(n.id);
  if (parent === undefined) return null;
  // the left side's main branches are drawn bottom to top: above one there is after it
  const after = n.depth === 1 && n.side === -1 ? where === "above" : where === "below";
  const kids = (tree.childrenOf.get(parent) ?? []).filter((k) => !dragged.includes(k.id));
  const i = kids.findIndex((k) => k.id === n.id);
  const before = after ? kids[i + 1]?.id ?? null : n.id;
  const gap = n.depth === 1 ? 12 : 4;
  return { kind: "between", parent, before, line: { x: n.x, y: where === "above" ? n.y - gap : n.y + n.h + gap, w: n.w } };
}
