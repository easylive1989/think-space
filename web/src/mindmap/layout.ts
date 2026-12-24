import type { MindColor, MindNode, MindTree } from "@think/shared";
import { radialPositions } from "./radial";

/**
 * Where each node of a mind map is drawn (草圖 A): the centre in the middle, its main branches to its right and left,
 * every branch growing outwards, a node's children stacked and centred on it. Pure: the sizes come from the page,
 * which measures the nodes as drawn.
 */

export interface Size { w: number; h: number }

/** a node as drawn: its box, how deep it is, which way it grows, and its branch's colour */
export interface Placed {
  id: string;
  x: number; y: number; w: number; h: number;
  /** 0 the centre, 1 a main branch, 2+ below */
  depth: number;
  /** 1 grows to the right, -1 to the left; the centre is 0 */
  side: 1 | -1 | 0;
  /** its main branch's colour (none for the centre) */
  color?: MindColor;
  /** how many nodes its folded branch hides (absent: not folded, or nothing under it) */
  hidden?: number;
  /** its children are drawn */
  open: boolean;
  /** its children, as drawn, top to bottom */
  kids: string[];
  /** its parent as drawn */
  parent?: string;
}

export interface Edge { from: string; to: string; d: string; color?: MindColor; main: boolean }

export interface MindLayout {
  nodes: Map<string, Placed>;
  /** the nodes drawn, in the order of the tree (a node, then each of its branches): the DOM's order */
  order: string[];
  edges: Edge[];
  /** around everything drawn, with the fold counts */
  bounds: { x: number; y: number; w: number; h: number };
}

/** the colours main branches take in turn, when they have not been given one */
export const AUTO_COLORS: readonly MindColor[] = ["blue", "orange", "green", "purple", "pink", "red", "yellow"];
export const ROOT_GAP = 56;
export const GAP = 36;
export const MAIN_SPACING = 24;
export const SPACING = 8;
/** the fold count's circle, beside a folded node */
export const BADGE = 22;
const BADGE_GAP = 6;

/** a main branch's colour: its own, or the next in turn by its place among the centre's children */
const mainColor = (node: MindNode, index: number): MindColor => node.data.color ?? AUTO_COLORS[index % AUTO_COLORS.length]!;

/**
 * How many of the main branches (`heights`, their blocks in order) go on the right, the rest on the left: the split
 * that makes the taller side as short as it can be, so one big branch does not leave the other side empty. Ties go to
 * the split nearest half by count. The right side always gets at least one.
 */
export function balancedSplit(heights: readonly number[], spacing: number): number {
  const n = heights.length;
  if (n <= 1) return n;
  const side = (from: number, to: number) => {
    const part = heights.slice(from, to);
    return part.length ? part.reduce((s, h) => s + h, 0) + spacing * (part.length - 1) : 0;
  };
  const half = Math.ceil(n / 2);
  let best = half, bestTall = Math.max(side(0, half), side(half, n));
  for (let k = 1; k <= n; k++) {
    const tall = Math.max(side(0, k), side(k, n));
    if (tall < bestTall || (tall === bestTall && Math.abs(k - half) < Math.abs(best - half))) { best = k; bestTall = tall; }
  }
  return best;
}

/**
 * `open`: folded branches shown this time anyway (a node opened from a link inside one); `size`: each node's box as
 * drawn (unmeasured ones count as empty).
 */
export function layoutMind<T extends MindNode>(tree: MindTree<T>, size: (id: string) => Size | undefined, open: ReadonlySet<string> = new Set()): MindLayout {
  const sizeOf = (id: string): Size => size(id) ?? { w: 0, h: 0 };
  const nodes = new Map<string, Placed>();
  const edges: Edge[] = [];
  const isOpen = (n: T) => (!n.data.folded || open.has(n.id)) && (tree.childrenOf.get(n.id)?.length ?? 0) > 0;
  const descendants = (id: string): number => (tree.childrenOf.get(id) ?? []).reduce((sum, c) => sum + 1 + descendants(c.id), 0);

  const blocks = new Map<string, number>();
  const block = (n: T, depth: number): number => {
    const own = sizeOf(n.id).h;
    if (!isOpen(n)) { blocks.set(n.id, own); return own; }
    const kids = tree.childrenOf.get(n.id)!;
    const spacing = depth === 0 ? MAIN_SPACING : SPACING;
    const sum = kids.reduce((s, c) => s + block(c, depth + 1), 0) + spacing * (kids.length - 1);
    const b = Math.max(own, sum);
    blocks.set(n.id, b);
    return b;
  };

  // anchors: boxes (the centre and main branches) are met at the middle of their side; the others at their underline
  const inAnchor = (p: Placed) => {
    const y = p.depth <= 1 ? p.y + p.h / 2 : p.y + p.h;
    return { x: p.side === 1 ? p.x : p.x + p.w, y };
  };
  const outAnchor = (p: Placed, side: 1 | -1) => {
    const y = p.depth <= 1 ? p.y + p.h / 2 : p.y + p.h;
    return { x: side === 1 ? p.x + p.w : p.x, y };
  };
  const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const mx = (a.x + b.x) / 2;
    return `M${r(a.x)} ${r(a.y)}C${r(mx)} ${r(a.y)} ${r(mx)} ${r(b.y)} ${r(b.x)} ${r(b.y)}`;
  };

  /** a line from a node to one right above or below it: from its top or bottom edge to the other's */
  const upright = (from: Placed, to: Placed) => {
    const down = to.y > from.y;
    const a = { x: from.x + from.w / 2, y: down ? from.y + from.h : from.y };
    const b = { x: to.x + to.w / 2, y: down ? to.y : to.y + to.h };
    const my = (a.y + b.y) / 2;
    return `M${r(a.x)} ${r(a.y)}C${r(a.x)} ${r(my)} ${r(b.x)} ${r(my)} ${r(b.x)} ${r(b.y)}`;
  };

  /** a branch below `parent`, its block's top at `top`; x is where its node's near edge goes */
  const place = (n: T, parent: Placed, side: 1 | -1, nearX: number, top: number, color: MindColor) => {
    const s = sizeOf(n.id);
    const b = blocks.get(n.id)!;
    const depth = parent.depth + 1;
    const p: Placed = {
      id: n.id, x: side === 1 ? nearX : nearX - s.w, y: top + (b - s.h) / 2, w: s.w, h: s.h, depth, side, color,
      open: isOpen(n), kids: [], parent: parent.id,
    };
    if (n.data.folded && !p.open) {
      const hidden = descendants(n.id);
      if (hidden > 0) p.hidden = hidden;
    }
    nodes.set(n.id, p);
    parent.kids.push(n.id);
    edges.push({ from: parent.id, to: n.id, d: curve(outAnchor(parent, side), inAnchor(p)), color, main: depth === 1 });
    if (p.open) stack(tree.childrenOf.get(n.id)!, p, side, color);
  };

  /** children stacked top to bottom, centred on their parent */
  const stack = (kids: readonly T[], parent: Placed, side: 1 | -1, color: MindColor | ((n: T) => MindColor)) => {
    const spacing = parent.depth === 0 ? MAIN_SPACING : SPACING;
    const total = kids.reduce((s, c) => s + blocks.get(c.id)!, 0) + spacing * (kids.length - 1);
    let top = parent.y + parent.h / 2 - total / 2;
    const gap = parent.depth === 0 ? ROOT_GAP : GAP;
    const nearX = side === 1 ? parent.x + parent.w + gap : parent.x - gap;
    for (const c of kids) {
      place(c, parent, side, nearX, top, typeof color === "function" ? color(c) : color);
      top += blocks.get(c.id)! + spacing;
    }
  };

  const root = tree.root;
  const rs = sizeOf(root.id);
  block(root, 0);
  const rootPlaced: Placed = { id: root.id, x: -rs.w / 2, y: -rs.h / 2, w: rs.w, h: rs.h, depth: 0, side: 0, open: isOpen(root), kids: [] };
  if (root.data.folded && !rootPlaced.open) {
    const hidden = descendants(root.id);
    if (hidden > 0) rootPlaced.hidden = hidden;
  }
  nodes.set(root.id, rootPlaced);
  if (rootPlaced.open && root.data.layout === "radial") {
    const main = tree.childrenOf.get(root.id)!;
    const kidsOf = (id: string) => { const n = tree.byId.get(id); return n && isOpen(n) ? tree.childrenOf.get(id)!.map((k) => k.id) : []; };
    const spots = radialPositions({
      root: root.id, kids: kidsOf, size: sizeOf, block: (id) => blocks.get(id)!, gap: GAP, spacing: SPACING,
      extra: (id) => { const n = tree.byId.get(id); return n?.data.folded && !isOpen(n) && descendants(id) > 0 ? BADGE_GAP + BADGE : 0; },
    });
    // boxes and lines from where each node is: a node, then its branches in the data's order
    const at = (n: T, parent: Placed, color: MindColor) => {
      const s = sizeOf(n.id), spot = spots.get(n.id)!;
      const p: Placed = {
        id: n.id, x: spot.x, y: spot.y, w: s.w, h: s.h, depth: parent.depth + 1, side: spot.side, color, open: isOpen(n), kids: [], parent: parent.id,
      };
      if (n.data.folded && !p.open) {
        const hidden = descendants(n.id);
        if (hidden > 0) p.hidden = hidden;
      }
      nodes.set(n.id, p);
      parent.kids.push(n.id);
      // the line leaves the parent on the side facing the child; one right above or below it is met top to bottom
      const over = p.x < parent.x + parent.w && p.x + p.w > parent.x;
      const out = p.x + p.w / 2 >= parent.x + parent.w / 2 ? 1 : -1;
      edges.push({ from: parent.id, to: n.id, d: over ? upright(parent, p) : curve(outAnchor(parent, out), inAnchor(p)), color, main: p.depth === 1 });
      if (p.open) for (const k of tree.childrenOf.get(n.id)!) at(k, p, color);
    };
    main.forEach((m, i) => at(m, rootPlaced, mainColor(m, i)));
  } else if (rootPlaced.open) {
    const main = tree.childrenOf.get(root.id)!;
    const colors = new Map(main.map((m, i) => [m.id, mainColor(m, i)]));
    const colorOf = (n: T) => colors.get(n.id)!;
    // clockwise: the right side top to bottom takes the first ones, the left side bottom to top the rest
    const split = root.data.layout === "right" ? main.length : balancedSplit(main.map((m) => blocks.get(m.id)!), MAIN_SPACING);
    const right = main.slice(0, split);
    const left = main.slice(split).reverse();
    // each side is centred on the centre by its own blocks
    if (right.length) stack(right, rootPlaced, 1, colorOf);
    if (left.length) stack(left, rootPlaced, -1, colorOf);
    // a node's kids in the tree's order, so the DOM and the keyboard follow the data (the left side is drawn reversed)
    rootPlaced.kids = main.map((m) => m.id).filter((id) => nodes.has(id));
  }

  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of nodes.values()) {
    const badge = p.hidden ? BADGE_GAP + BADGE : 0;
    x0 = Math.min(x0, p.x - (p.side === -1 ? badge : 0));
    x1 = Math.max(x1, p.x + p.w + (p.side !== -1 ? badge : 0));
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y + p.h);
  }
  return { nodes, order: treeOrder(rootPlaced, nodes), edges, bounds: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
}

/** a node, then each branch below it in the data's order */
function treeOrder(root: Placed, nodes: Map<string, Placed>): string[] {
  const out: string[] = [];
  const walk = (p: Placed) => {
    out.push(p.id);
    for (const k of p.kids) walk(nodes.get(k)!);
  };
  walk(root);
  return out;
}

const r = (n: number) => Math.round(n * 10) / 10;

/** where the fold count of a folded node is drawn: beside its outer side, centred on its line */
export function badgeAt(p: Placed): { x: number; y: number } {
  const y = p.depth <= 1 ? p.y + p.h / 2 : p.y + p.h;
  return { x: p.side === -1 ? p.x - BADGE_GAP - BADGE : p.x + p.w + BADGE_GAP, y: y - BADGE / 2 };
}
