import type { Box } from "./use-viewport";

/** the box around these points (a link's line, for bringing it into view) */
export function pointsBox(points: readonly (readonly [number, number])[]): Box {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** a line through these corners, its corners rounded by up to `r` */
export function roundedPath(points: readonly (readonly [number, number])[], r: number): string {
  let d = `M${points[0]![0]} ${points[0]![1]}`;
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i]!;
    const next = points[i + 1];
    if (!next) { d += `L${x} ${y}`; break; }
    const [px, py] = points[i - 1]!;
    const inLen = Math.abs(x - px) + Math.abs(y - py);
    const outLen = Math.abs(next[0] - x) + Math.abs(next[1] - y);
    const k = Math.min(r, inLen / 2, outLen / 2);
    const ax = x - Math.sign(x - px) * k;
    const ay = y - Math.sign(y - py) * k;
    const bx = x + Math.sign(next[0] - x) * k;
    const by = y + Math.sign(next[1] - y) * k;
    d += `L${ax} ${ay}Q${x} ${y} ${bx} ${by}`;
  }
  return d;
}
