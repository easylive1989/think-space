import type { FoundLoop, LoopDiagram, LoopLinkData, LoopNodeData } from "@think/shared";
import type { Box, Size } from "../diagram/use-viewport";

/**
 * A causal loop diagram laid out (docs/superpowers/specs/2026-11-26-loop-diagram-design.md 4): each loop as near a
 * ring as it goes, written here without a library. A pure function of the diagram, its loops and the sizes its
 * variables are drawn at (rounded up to SNAP, so typing a letter does not move anything); the same in, the same out.
 *
 * 1. Linked variables (either way) are a block; the blocks left to right in the order made, a new row when one is full.
 * 2. In a block: the longest loop first, its variables round a ring; each next loop with some of its variables there
 *    already has the rest along an arc between them, bulging away from the block's middle (round a ring of its own
 *    when only one is there); a variable on no loop goes beyond the first it is linked to that is placed.
 * 3. Relaxed a fixed number of steps (fewer in a big block), Fruchterman and Reingold's way: each link a spring, every
 *    two variables pushing apart, each move no longer than a temperature that falls to nothing.
 * 4. Overlaps pushed apart (each box with GAP around it), then the block moved to start at (0, 0).
 * 5. Each link a quadratic curve from the edge of its cause to the edge of its effect, bent away from the middle of
 *    the first loop it is on (to the right of where it goes, when on none, or when that is no side: two variables
 *    linked both ways, so the two links bend apart); its sign beside its head on the outside of the bend.
 */

export interface PlacedVar extends Box { id: string }
export type Point = [number, number];
export interface PlacedLoopLink {
  id: string; from: string; to: string;
  /** the curve: from its cause's edge, through (towards) `ctrl`, to its effect's edge */
  start: Point; ctrl: Point; end: Point;
  /** where its sign is drawn (its centre) */
  sign: { x: number; y: number };
  /** the curve's middle, and across it there (a unit vector): where a delay's two short lines go */
  mid: { x: number; y: number; nx: number; ny: number };
}
export interface LoopLayout {
  nodes: Map<string, PlacedVar>;
  links: Map<string, PlacedLoopLink>;
  bounds: Box;
  /** the variables as they are read: in the order they were made */
  order: string[];
}
export interface PlacedMark {
  key: string;
  /** the mark's centre */
  x: number; y: number;
  /** which way round the loop goes on the page */
  clockwise: boolean;
  /** what it takes up, its name under it included */
  box: Box;
}

/** sizes are rounded up to this, so a few more letters do not lay the diagram out again */
export const SNAP = 8;
/** room kept round every variable */
const GAP = 24;
/** a line starts and ends this far off a variable */
const PAD = 6;
/** a row of blocks is at most this wide; blocks this far apart */
const ROW_MAX = 2_400;
const BLOCK_GAP = 120;
/** how far a link bends, a share of its length */
const BEND = 0.2;
/** the sign: how far along the curve, how far off it */
const SIGN_AT = 0.8;
const SIGN_OFF = 13;
/** a loop's mark: its circle's radius, and its name's line */
export const MARK_R = 17;
const NAME_H = 20;
/** pairs of variables pushed apart in all the steps of one block, at most: a big block takes fewer steps */
const RELAX_WORK = 1_200_000;
const RELAX_STEPS = 120;
const OVERLAP_PASSES = 60;
const DEFAULT_SIZE: Size = { w: 96, h: 32 };

type Like = { id: string; kind?: string; text: string; data: unknown };

const snap = (v: number) => Math.max(SNAP, Math.ceil(v / SNAP) * SNAP);

/** a point on a quadratic curve, and the way it goes there */
function onCurve(s: Point, c: Point, e: Point, t: number): { p: Point; d: Point } {
  const u = 1 - t;
  return {
    p: [u * u * s[0] + 2 * u * t * c[0] + t * t * e[0], u * u * s[1] + 2 * u * t * c[1] + t * t * e[1]],
    d: [2 * u * (c[0] - s[0]) + 2 * t * (e[0] - c[0]), 2 * u * (c[1] - s[1]) + 2 * t * (e[1] - c[1])],
  };
}

/** where a ray from a box's centre towards `to` leaves the box (with `pad` round it); null when `to` is inside it */
function exitPoint(cx: number, cy: number, hw: number, hh: number, to: Point, pad: number): Point | null {
  const dx = to[0] - cx;
  const dy = to[1] - cy;
  const t = Math.min(dx ? (hw + pad) / Math.abs(dx) : Infinity, dy ? (hh + pad) / Math.abs(dy) : Infinity);
  return t < 1 ? [cx + dx * t, cy + dy * t] : null;
}

/** a curve as an SVG path */
export const curvePath = (l: Pick<PlacedLoopLink, "start" | "ctrl" | "end">) =>
  `M${l.start[0]} ${l.start[1]}Q${l.ctrl[0]} ${l.ctrl[1]} ${l.end[0]} ${l.end[1]}`;

export function layoutLoops<T extends Like>(d: LoopDiagram<T>, loops: readonly FoundLoop[], sizeOf: (id: string) => Size | undefined): LoopLayout {
  const n = d.nodes.length;
  const ids = d.nodes.map((v) => v.id);
  const index = new Map(ids.map((id, i) => [id, i]));
  const w = new Float64Array(n);
  const h = new Float64Array(n);
  ids.forEach((id, i) => {
    const s = sizeOf(id) ?? DEFAULT_SIZE;
    w[i] = snap(s.w);
    h[i] = snap(s.h);
  });
  // linked either way, each pair once
  const nbr: number[][] = ids.map(() => []);
  const edges: [number, number][] = [];
  const paired = new Set<string>();
  for (const l of d.links as (T & { data: LoopLinkData })[]) {
    const a = index.get(l.data.from)!;
    const b = index.get(l.data.to)!;
    const k = a < b ? `${a} ${b}` : `${b} ${a}`;
    if (paired.has(k)) continue;
    paired.add(k);
    edges.push([a, b]);
    nbr[a]!.push(b);
    nbr[b]!.push(a);
  }
  for (const list of nbr) list.sort((p, q) => p - q);

  // ---- 1. blocks, in the order made
  const blockOf = new Int32Array(n).fill(-1);
  const blocks: number[][] = [];
  for (let s = 0; s < n; s++) {
    if (blockOf[s] !== -1) continue;
    const b = blocks.length;
    const members = [s];
    blockOf[s] = b;
    for (let i = 0; i < members.length; i++) {
      for (const v of nbr[members[i]!]!) if (blockOf[v] === -1) { blockOf[v] = b; members.push(v); }
    }
    members.sort((p, q) => p - q);
    blocks.push(members);
  }
  const loopNodes = loops.map((l) => l.nodes.map((id) => index.get(id)).filter((i): i is number => i !== undefined));

  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const placed = new Uint8Array(n);
  const blockBoxes: Box[] = [];

  for (const members of blocks) {
    const m = members.length;
    const block = blockOf[members[0]!]!;
    let rsum = 0;
    for (const i of members) rsum += Math.hypot(w[i]!, h[i]!) / 2;
    /** a link's length at rest */
    const k = 2 * (rsum / m) + 56;
    const middle = (): Point => {
      let sx = 0, sy = 0, c = 0;
      for (const i of members) if (placed[i]) { sx += x[i]!; sy += y[i]!; c++; }
      return c ? [sx / c, sy / c] : [0, 0];
    };
    const ringRadius = (count: number) => (count <= 1 ? 0 : count === 2 ? k / 2 : k / (2 * Math.sin(Math.PI / count)));

    // ---- 2. where each starts: the loops, longest first
    const mine = loopNodes.map((ns, i) => ({ ns, i })).filter((l) => l.ns.length && blockOf[l.ns[0]!] === block)
      .sort((p, q) => q.ns.length - p.ns.length || p.i - q.i);
    for (const { ns } of mine) {
      const there = ns.filter((i) => placed[i]);
      if (there.length === ns.length) continue;
      if (there.length === 0) {
        // a ring of its own: in the middle of the block, else beside what is placed
        let cx = 0, cy = 0;
        const R = ringRadius(ns.length);
        if (members.some((i) => placed[i])) {
          let right = -Infinity;
          for (const i of members) if (placed[i]) right = Math.max(right, x[i]! + w[i]! / 2);
          cx = right + R + k;
          cy = middle()[1];
        }
        ns.forEach((i, j) => {
          const a = -Math.PI / 2 + (2 * Math.PI * j) / ns.length;
          x[i] = cx + R * Math.cos(a);
          y[i] = cy + R * Math.sin(a);
          placed[i] = 1;
        });
        continue;
      }
      const [mx, my] = middle();
      // round the loop from a variable that is there: each run of ones that are not, between two that are
      const startAt = ns.findIndex((i) => placed[i]);
      const turn = [...ns.slice(startAt), ...ns.slice(0, startAt)];
      for (let j = 0; j < turn.length;) {
        if (placed[turn[j]!]) { j++; continue; }
        const p = turn[j - 1]!;
        let e = j;
        while (e < turn.length && !placed[turn[e]!]) e++;
        const run = turn.slice(j, e);
        const q = turn[e % turn.length]!;
        if (p === q) {
          // only one there: a ring through it, away from the block's middle
          let dx = x[p]! - mx, dy = y[p]! - my;
          const len = Math.hypot(dx, dy);
          if (len < 1) { dx = 1; dy = 0; } else { dx /= len; dy /= len; }
          const R = ringRadius(run.length + 1);
          const cx = x[p]! + dx * R, cy = y[p]! + dy * R;
          const a0 = Math.atan2(y[p]! - cy, x[p]! - cx);
          run.forEach((i, r) => {
            const a = a0 + (2 * Math.PI * (r + 1)) / (run.length + 1);
            x[i] = cx + R * Math.cos(a);
            y[i] = cy + R * Math.sin(a);
            placed[i] = 1;
          });
        } else {
          // an arc from one to the other, bulging away from the block's middle
          const cx = x[q]! - x[p]!, cy = y[q]! - y[p]!;
          const L = Math.hypot(cx, cy) || 1;
          let nx = -cy / L, ny = cx / L;
          const bx = (x[p]! + x[q]!) / 2 - mx, by = (y[p]! + y[q]!) / 2 - my;
          if (nx * bx + ny * by < -1e-6) { nx = -nx; ny = -ny; }
          const bulge = Math.max(k * 0.8, ((run.length + 1) * k - L) / 2);
          run.forEach((i, r) => {
            const t = (r + 1) / (run.length + 1);
            const s = Math.sin(Math.PI * t) * bulge;
            x[i] = x[p]! + cx * t + nx * s;
            y[i] = y[p]! + cy * t + ny * s;
            placed[i] = 1;
          });
        }
        j = e;
      }
    }
    // a variable on no loop: beyond the first placed one it is linked to (from the block's first, when none is)
    if (!members.some((i) => placed[i])) { x[members[0]!] = 0; y[members[0]!] = 0; placed[members[0]!] = 1; }
    const queue = members.filter((i) => placed[i]);
    for (let qi = 0; qi < queue.length; qi++) {
      const v = queue[qi]!;
      const [mx, my] = middle();
      let dx = x[v]! - mx, dy = y[v]! - my;
      const len = Math.hypot(dx, dy);
      if (len < 1) { dx = 1; dy = 0; } else { dx /= len; dy /= len; }
      let c = 0;
      for (const u of nbr[v]!) {
        if (placed[u]) continue;
        const turnBy = (c % 2 ? 1 : -1) * Math.ceil(c / 2) * 0.6;
        c++;
        const cos = Math.cos(turnBy), sin = Math.sin(turnBy);
        x[u] = x[v]! + (dx * cos - dy * sin) * k;
        y[u] = y[v]! + (dx * sin + dy * cos) * k;
        placed[u] = 1;
        queue.push(u);
      }
    }

    // ---- 3. relaxed
    if (m > 1) {
      const steps = Math.max(8, Math.min(RELAX_STEPS, Math.floor(RELAX_WORK / (m * m))));
      const k2 = k * k;
      const fx = new Float64Array(m);
      const fy = new Float64Array(m);
      const local = new Map(members.map((i, j) => [i, j]));
      const mine2 = edges.filter(([a]) => blockOf[a] === block).map(([a, b]) => [local.get(a)!, local.get(b)!] as const);
      const px = Float64Array.from(members, (i) => x[i]!);
      const py = Float64Array.from(members, (i) => y[i]!);
      for (let s = 0; s < steps; s++) {
        const temp = k * 0.3 * (1 - s / steps);
        fx.fill(0);
        fy.fill(0);
        for (let a = 0; a < m; a++) {
          for (let b = a + 1; b < m; b++) {
            let dx = px[a]! - px[b]!, dy = py[a]! - py[b]!;
            let d2 = dx * dx + dy * dy;
            if (d2 < 1) { dx = a - b || 1; dy = 0.5; d2 = dx * dx + dy * dy; }
            const f = k2 / d2;
            fx[a] = fx[a]! + dx * f; fy[a] = fy[a]! + dy * f;
            fx[b] = fx[b]! - dx * f; fy[b] = fy[b]! - dy * f;
          }
        }
        for (const [a, b] of mine2) {
          const dx = px[a]! - px[b]!, dy = py[a]! - py[b]!;
          const f = Math.hypot(dx, dy) / k;
          fx[a] = fx[a]! - dx * f; fy[a] = fy[a]! - dy * f;
          fx[b] = fx[b]! + dx * f; fy[b] = fy[b]! + dy * f;
        }
        for (let a = 0; a < m; a++) {
          const len = Math.hypot(fx[a]!, fy[a]!);
          if (len < 1e-9) continue;
          const step = Math.min(len, temp) / len;
          px[a] = px[a]! + fx[a]! * step;
          py[a] = py[a]! + fy[a]! * step;
        }
      }
      members.forEach((i, j) => { x[i] = px[j]!; y[i] = py[j]!; });
    }

    // ---- 4. no overlaps, then from (0, 0)
    for (let pass = 0; pass < OVERLAP_PASSES; pass++) {
      let moved = false;
      for (let a = 0; a < m; a++) {
        const i = members[a]!;
        for (let b = a + 1; b < m; b++) {
          const j = members[b]!;
          const ox = (w[i]! + w[j]!) / 2 + GAP - Math.abs(x[i]! - x[j]!);
          if (ox <= 0) continue;
          const oy = (h[i]! + h[j]!) / 2 + GAP - Math.abs(y[i]! - y[j]!);
          if (oy <= 0) continue;
          moved = true;
          if (ox / (w[i]! + w[j]!) < oy / (h[i]! + h[j]!)) {
            const sx = x[i]! < x[j]! || (x[i] === x[j] && a < b) ? -1 : 1;
            x[i] = x[i]! + (sx * ox) / 2;
            x[j] = x[j]! - (sx * ox) / 2;
          } else {
            const sy = y[i]! < y[j]! || (y[i] === y[j] && a < b) ? -1 : 1;
            y[i] = y[i]! + (sy * oy) / 2;
            y[j] = y[j]! - (sy * oy) / 2;
          }
        }
      }
      if (!moved) break;
    }
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const i of members) {
      left = Math.min(left, x[i]! - w[i]! / 2);
      top = Math.min(top, y[i]! - h[i]! / 2);
      right = Math.max(right, x[i]! + w[i]! / 2);
      bottom = Math.max(bottom, y[i]! + h[i]! / 2);
    }
    for (const i of members) { x[i] = x[i]! - left; y[i] = y[i]! - top; }
    blockBoxes.push({ x: 0, y: 0, w: right - left, h: bottom - top });
  }

  // ---- blocks side by side, a new row when one is full
  let cx = 0, cy = 0, rowH = 0;
  blocks.forEach((members, b) => {
    const box = blockBoxes[b]!;
    if (cx > 0 && cx + box.w > ROW_MAX) { cx = 0; cy += rowH + BLOCK_GAP; rowH = 0; }
    for (const i of members) { x[i] = x[i]! + cx; y[i] = y[i]! + cy; }
    cx += box.w + BLOCK_GAP;
    rowH = Math.max(rowH, box.h);
  });

  const nodes = new Map<string, PlacedVar>();
  ids.forEach((id, i) => {
    nodes.set(id, { id, x: Math.round(x[i]! - w[i]! / 2), y: Math.round(y[i]! - h[i]! / 2), w: w[i]!, h: h[i]! });
  });

  // ---- 5. the links
  const centre = (id: string): Point => { const p = nodes.get(id)!; return [p.x + p.w / 2, p.y + p.h / 2]; };
  const loopMiddle = loops.map((l) => {
    let sx = 0, sy = 0;
    for (const id of l.nodes) { const [px, py] = centre(id); sx += px; sy += py; }
    return [sx / l.nodes.length, sy / l.nodes.length] as Point;
  });
  const firstLoop = new Map<string, number>();
  loops.forEach((l, i) => { for (const id of l.links) if (!firstLoop.has(id)) firstLoop.set(id, i); });
  const links = new Map<string, PlacedLoopLink>();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const grow = (px: number, py: number, r = 0) => {
    minX = Math.min(minX, px - r); minY = Math.min(minY, py - r);
    maxX = Math.max(maxX, px + r); maxY = Math.max(maxY, py + r);
  };
  for (const p of nodes.values()) { grow(p.x, p.y); grow(p.x + p.w, p.y + p.h); }
  for (const l of d.links as (T & { data: LoopLinkData })[]) {
    const a = centre(l.data.from);
    const b = centre(l.data.to);
    const tx = b[0] - a[0], ty = b[1] - a[1];
    const L = Math.hypot(tx, ty) || 1;
    const rx = -ty / L, ry = tx / L;
    const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let side = 1;
    const on = firstLoop.get(l.id);
    if (on !== undefined) {
      const [ox, oy] = loopMiddle[on]!;
      const s = rx * (mid[0] - ox) + ry * (mid[1] - oy);
      if (s < -1e-6) side = -1;
    }
    const ctrl: Point = [mid[0] + rx * side * BEND * L, mid[1] + ry * side * BEND * L];
    const pf = nodes.get(l.data.from)!;
    const pt = nodes.get(l.data.to)!;
    // towards the bend; straight at the other end when the bend is in the box (two variables very near)
    const start = exitPoint(a[0], a[1], pf.w / 2, pf.h / 2, ctrl, PAD) ?? exitPoint(a[0], a[1], pf.w / 2, pf.h / 2, b, PAD) ?? a;
    const end = exitPoint(b[0], b[1], pt.w / 2, pt.h / 2, ctrl, PAD) ?? exitPoint(b[0], b[1], pt.w / 2, pt.h / 2, a, PAD) ?? b;
    const across = (t: number) => {
      const { p, d: dir } = onCurve(start, ctrl, end, t);
      const len = Math.hypot(dir[0], dir[1]) || 1;
      return { p, nx: (-dir[1] / len) * side, ny: (dir[0] / len) * side };
    };
    const s = across(SIGN_AT);
    const c = across(0.5);
    const sign = { x: s.p[0] + s.nx * SIGN_OFF, y: s.p[1] + s.ny * SIGN_OFF };
    links.set(l.id, { id: l.id, from: l.data.from, to: l.data.to, start, ctrl, end, sign, mid: { x: c.p[0], y: c.p[1], nx: c.nx, ny: c.ny } });
    grow(ctrl[0], ctrl[1]);
    grow(sign.x, sign.y, 10);
  }
  const bounds = nodes.size ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY } : { x: 0, y: 0, w: 0, h: 0 };
  return { nodes, links, bounds, order: ids };
}

/**
 * Each loop's mark: in the middle of its variables, pushed off any variable or mark it would cover (its name, `named`,
 * under it); which way round the loop goes on the page from its variables' places, in its order.
 */
export function placeMarks(layout: LoopLayout, loops: readonly FoundLoop[], named: (key: string) => string | undefined = () => undefined): Map<string, PlacedMark> {
  const out = new Map<string, PlacedMark>();
  const taken: Box[] = [...layout.nodes.values()];
  const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const loop of loops) {
    const pts = loop.nodes.map((id) => { const p = layout.nodes.get(id)!; return [p.x + p.w / 2, p.y + p.h / 2] as Point; });
    if (!pts.length) continue;
    let x = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    let y = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    let area = 0;
    pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]!; area += p[0] * q[1] - q[0] * p[1]; });
    const name = named(loop.key);
    const half = Math.max(MARK_R, name ? Math.min(160, 8 + 7 * [...name].length) / 2 : 0) + 4;
    const below = MARK_R + (name ? NAME_H : 0) + 4;
    const boxAt = (): Box => ({ x: x - half, y: y - MARK_R - 4, w: 2 * half, h: MARK_R + 4 + below });
    for (let tries = 0; tries < 40; tries++) {
      const box = boxAt();
      const hit = taken.find((t) => overlap(box, t));
      if (!hit) break;
      // away from what it covers, just far enough
      let dx = x - (hit.x + hit.w / 2), dy = y - (hit.y + hit.h / 2);
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) { dx = 0; dy = 1; }
      const pushX = dx > 0 ? hit.x + hit.w - box.x : box.x + box.w - hit.x;
      const pushY = dy > 0 ? hit.y + hit.h - box.y : box.y + box.h - hit.y;
      if (Math.abs(dx) * pushY > Math.abs(dy) * pushX) x += Math.sign(dx || 1) * (pushX + 1);
      else y += Math.sign(dy || 1) * (pushY + 1);
    }
    const box = boxAt();
    taken.push(box);
    out.set(loop.key, { key: loop.key, x, y, clockwise: area >= 0, box });
  }
  return out;
}

export type ArrowKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

/** the variable an arrow key moves to: the nearest in that direction (within 45° of it) */
export function neighbour(layout: LoopLayout, id: string, key: ArrowKey): string | null {
  const from = layout.nodes.get(id);
  if (!from) return null;
  const cx = from.x + from.w / 2;
  const cy = from.y + from.h / 2;
  let best: string | null = null;
  let score = Infinity;
  for (const n of layout.nodes.values()) {
    if (n.id === id) continue;
    const dx = n.x + n.w / 2 - cx;
    const dy = n.y + n.h / 2 - cy;
    const [ahead, aside] = key === "ArrowDown" ? [dy, dx] : key === "ArrowUp" ? [-dy, dx] : key === "ArrowRight" ? [dx, dy] : [-dx, dy];
    if (ahead <= 0 || Math.abs(aside) > ahead) continue;
    const s = Math.hypot(ahead, aside);
    if (s < score) { score = s; best = n.id; }
  }
  return best;
}

/** a key for what the layout depends on: the variables, their sizes (snapped) and the links; the same key, the same layout */
export function layoutKey<T extends Like>(d: LoopDiagram<T>, sizeOf: (id: string) => Size | undefined): string {
  const parts: string[] = [];
  for (const v of d.nodes as (T & { data: LoopNodeData })[]) {
    const s = sizeOf(v.id) ?? DEFAULT_SIZE;
    parts.push(`${v.id}:${snap(s.w)}x${snap(s.h)}`);
  }
  parts.push("|");
  for (const l of d.links as (T & { data: LoopLinkData })[]) parts.push(`${l.id}:${l.data.from}>${l.data.to}`);
  return parts.join(",");
}
