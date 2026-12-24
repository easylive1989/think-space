/**
 * 放射 (layout "radial", ADR 0084): the centre in the middle, each main branch with what it holds packed around it
 * as one cluster, the clusters put all around the centre. A big map fills a screen-shaped area instead of one tall
 * column. Pure, like `layoutMind`, which turns these positions into boxes and lines.
 *
 * How: a branch no taller than `HUB_LIMIT` (drawn the usual way, growing outwards from its node) is one block. A main
 * branch, and any branch taller than that, is a hub: its node alone, its children's blocks and hubs put one by one at
 * the nearest free place around it, heading away from the centre. Each cluster is then slid out from the centre along
 * its own direction (wider than tall, like a screen) until it touches nothing already there.
 */

export interface Spot { x: number; y: number; side: 1 | -1 }

export interface RadialInput {
  root: string;
  /** a node's children as drawn (none when folded) */
  kids: (id: string) => readonly string[];
  size: (id: string) => { w: number; h: number };
  /** how tall a branch is when drawn growing one way (its block) */
  block: (id: string) => number;
  /** room beside a node for its fold count */
  extra: (id: string) => number;
  gap: number;
  spacing: number;
}

/** a branch taller than this is opened up around its node instead of drawn as one block */
export const HUB_LIMIT = 520;
/** room kept around everything placed */
const MARGIN = 12;
/** how much wider than tall the clusters are spread, like a screen */
const WIDE = 1.6;
const CELL = 160;
/** how far apart the places tried are: out from the middle, and around it */
const STEP = 12;
const ARC = 24;

interface Rect { x0: number; y0: number; x1: number; y1: number }

/** placed rectangles, found by a grid so a big map's thousands of tries stay quick */
class Space {
  readonly rects: Rect[] = [];
  private grid = new Map<number, Rect[]>();
  private static key(gx: number, gy: number) { return gx * 65_536 + gy; }
  hits(r: Rect, dx = 0, dy = 0): boolean {
    const x0 = r.x0 + dx - MARGIN, y0 = r.y0 + dy - MARGIN, x1 = r.x1 + dx + MARGIN, y1 = r.y1 + dy + MARGIN;
    const gx1 = Math.floor(x1 / CELL), gy0 = Math.floor(y0 / CELL), gy1 = Math.floor(y1 / CELL);
    for (let gx = Math.floor(x0 / CELL); gx <= gx1; gx++) {
      for (let gy = gy0; gy <= gy1; gy++) {
        const l = this.grid.get(Space.key(gx, gy));
        if (!l) continue;
        for (const q of l) if (x0 < q.x1 && x1 > q.x0 && y0 < q.y1 && y1 > q.y0) return true;
      }
    }
    return false;
  }
  add(r: Rect) {
    this.rects.push(r);
    for (let gx = Math.floor(r.x0 / CELL); gx <= Math.floor(r.x1 / CELL); gx++) {
      for (let gy = Math.floor(r.y0 / CELL); gy <= Math.floor(r.y1 / CELL); gy++) {
        const k = Space.key(gx, gy), l = this.grid.get(k);
        if (l) l.push(r); else this.grid.set(k, [r]);
      }
    }
  }
}

/** which way a piece heading `a` grows: right unless it heads left (straight up or down: right) */
const sideOf = (a: number): 1 | -1 => (Math.cos(a) > -1e-9 ? 1 : -1);

/** a piece to put down: positions relative to its anchor (where the line from its parent ends) and its bounds */
interface Piece { at: { id: string; x: number; y: number }[]; box: Rect }

/**
 * The last clusters made, by main branch: typing in one node makes only its own branch's cluster again (one map is
 * open at a time; ones not drawn this time are dropped).
 */
const clusters = new Map<string, { sig: string; c: { at: Map<string, Spot>; rects: Rect[] } }>();

export function radialPositions(o: RadialInput): Map<string, Spot> {
  const out = new Map<string, Spot>();
  const anchorY = (id: string, depth: number) => (depth <= 1 ? o.size(id).h / 2 : o.size(id).h);

  /** a branch drawn growing one way (`s`), the usual way: children stacked and centred on their parent */
  const blockPiece = (id: string, depth: number, s: 1 | -1): Piece => {
    const at: Piece["at"] = [];
    let box: Rect = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const put = (n: string, d: number, nearX: number, top: number) => {
      const { w, h } = o.size(n);
      const x = s === 1 ? nearX : nearX - w;
      const y = top + (o.block(n) - h) / 2;
      at.push({ id: n, x, y });
      const e = o.extra(n);
      box = { x0: Math.min(box.x0, x - (s === -1 ? e : 0)), y0: Math.min(box.y0, y), x1: Math.max(box.x1, x + w + (s === 1 ? e : 0)), y1: Math.max(box.y1, y + h) };
      const kids = o.kids(n);
      if (!kids.length) return;
      let t = y + h / 2 - (kids.reduce((sum, k) => sum + o.block(k), 0) + o.spacing * (kids.length - 1)) / 2;
      const nx = s === 1 ? x + w + o.gap : x - o.gap;
      for (const k of kids) { put(k, d + 1, nx, t); t += o.block(k) + o.spacing; }
    };
    put(id, depth, 0, 0);
    // the anchor: the near side of its node, at its line
    const first = at[0]!;
    const ax = s === 1 ? first.x : first.x + o.size(id).w, ay = first.y + anchorY(id, depth);
    for (const a of at) { a.x -= ax; a.y -= ay; }
    return { at, box: { x0: box.x0 - ax, y0: box.y0 - ay, x1: box.x1 - ax, y1: box.y1 - ay } };
  };
  const nodePiece = (id: string, depth: number, s: 1 | -1): Piece => {
    const { w, h } = o.size(id);
    const x = s === 1 ? 0 : -w, y = -anchorY(id, depth);
    return { at: [{ id, x, y }], box: { x0: x, y0: y, x1: x + w, y1: y + h } };
  };

  /** the nearest free place for a piece around `p`, heading `dir` give or take `spread`; it is put there */
  const putNear = (space: Space, piece: (s: 1 | -1) => Piece, p: { x: number; y: number }, dir: number, spread: number, from: number) => {
    for (let r = from; ; r += Math.max(STEP, r / 40)) {
      const steps = Math.max(1, Math.ceil((spread * r) / ARC));
      for (let i = 0; i <= steps; i++) {
        for (const sign of i ? [1, -1] : [1]) {
          const a = dir + (sign * spread * i) / steps;
          const x = p.x + r * Math.cos(a), y = p.y + r * Math.sin(a);
          const s = sideOf(a);
          const pc = piece(s);
          const rect = { x0: x + pc.box.x0, y0: y + pc.box.y0, x1: x + pc.box.x1, y1: y + pc.box.y1 };
          if (!space.hits(rect)) {
            space.add(rect);
            return pc.at.map((a2) => ({ id: a2.id, x: x + a2.x, y: y + a2.y, side: s }));
          }
        }
      }
    }
  };

  /** one main branch and what it holds, its node's middle at (0, 0) */
  const cluster = (main: string, dir: number) => {
    const space = new Space();
    const at = new Map<string, Spot>();
    const { w, h } = o.size(main);
    const side = sideOf(dir);
    at.set(main, { x: -w / 2, y: -h / 2, side });
    space.add({ x0: -w / 2 - o.extra(main), y0: -h / 2, x1: w / 2 + o.extra(main), y1: h / 2 });
    const middle = (id: string) => { const p = at.get(id)!, s = o.size(id); return { x: p.x + s.w / 2, y: p.y + s.h / 2 }; };
    const grow = (hub: string, depth: number, heading: number, spread: number) => {
      const p = middle(hub);
      const from = o.size(hub).w / 2 + 30;
      for (const k of o.kids(hub)) {
        if (o.kids(k).length && o.block(k) > HUB_LIMIT) {
          for (const a of putNear(space, (s) => nodePiece(k, depth + 1, s), p, heading, spread, from)) at.set(a.id, a);
          const q = middle(k);
          grow(k, depth + 1, Math.atan2(q.y - p.y, q.x - p.x), Math.PI * 0.4);
        } else {
          const pieces: Partial<Record<1 | -1, Piece>> = {};
          for (const a of putNear(space, (s) => (pieces[s] ??= blockPiece(k, depth + 1, s)), p, heading, spread, from)) at.set(a.id, a);
        }
      }
    };
    grow(main, 1, dir, Math.PI * 0.75);
    return { at, rects: space.rects };
  };

  const root = o.size(o.root);
  out.set(o.root, { x: -root.w / 2, y: -root.h / 2, side: 1 });
  const world = new Space();
  world.add({ x0: -root.w / 2 - o.extra(o.root), y0: -root.h / 2, x1: root.w / 2 + o.extra(o.root), y1: root.h / 2 });
  /** what a cluster depends on: its direction, and each node's box, fold count and children */
  const signature = (m: string, dir: number) => {
    const parts = [dir.toFixed(6)];
    const walk = (id: string) => {
      const { w, h } = o.size(id), kids = o.kids(id);
      parts.push(`${id}:${w}:${h}:${o.extra(id)}:${kids.length}`);
      for (const k of kids) walk(k);
    };
    walk(m);
    return parts.join("|");
  };
  const seen = new Set<string>();
  const main = o.kids(o.root);
  // each main branch gets a slice of the circle by its size, clockwise from the top, the first one centred on the top
  const weight = main.map((m) => Math.sqrt(o.block(m)) + 20);
  const total = weight.reduce((a, b) => a + b, 0);
  let angle = -Math.PI / 2 - (weight[0] ?? 0) / total * Math.PI;
  main.forEach((m, i) => {
    // rounded: the first one's is straight up give or take a last bit, which must not flip its side between two runs
    const span = (weight[i]! / total) * 2 * Math.PI, dir = Math.round((angle + span / 2) * 1e6) / 1e6;
    angle += span;
    const sig = signature(m, dir);
    const kept = clusters.get(m);
    const c = kept?.sig === sig ? kept.c : cluster(m, dir);
    clusters.set(m, { sig, c });
    seen.add(m);
    for (let r = root.w / 2 + 80; ; r += Math.max(STEP, r / 40)) {
      const steps = Math.max(1, Math.ceil(((span / 2) * r) / ARC));
      for (let k = 0; k <= steps; k++) {
        for (const sign of k ? [1, -1] : [1]) {
          const a = dir + (sign * (span / 2) * k) / steps;
          const dx = r * Math.cos(a) * WIDE, dy = r * Math.sin(a);
          if (c.rects.some((q) => world.hits(q, dx, dy))) continue;
          for (const q of c.rects) world.add({ x0: q.x0 + dx, y0: q.y0 + dy, x1: q.x1 + dx, y1: q.y1 + dy });
          // the main branch faces the way it ended up from the centre
          for (const [id, p] of c.at) out.set(id, { x: p.x + dx, y: p.y + dy, side: id === m ? (dx >= 0 ? 1 : -1) : p.side });
          return;
        }
      }
    }
  });
  for (const id of [...clusters.keys()]) if (!seen.has(id)) clusters.delete(id);
  return out;
}
