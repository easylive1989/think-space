/**
 * The colour names AI 生成, the CLI and the connector draw with, and where a batch of new things goes on a whiteboard
 * (near the owner's view, in free room).
 */

/** the colours a card or a shape may be filled with (the sticky note colours, white and grey) */
export const FILL_COLORS = {
  yellow: "#fff3a3", orange: "#ffd6a5", green: "#caffbf", blue: "#a0c4ff", pink: "#ffc6ff", white: "#ffffff", gray: "#e9ecef",
} as const;
export type FillColor = keyof typeof FILL_COLORS;
/** the colours a line, an outline or native text may be drawn in */
export const STROKE_COLORS = {
  black: "#1e1e1e", gray: "#868e96", red: "#e03131", orange: "#f08c00", green: "#2f9e44", blue: "#1971c2", purple: "#9c36b5",
} as const;
export type StrokeColor = keyof typeof STROKE_COLORS;

export interface Box { x: number; y: number; width: number; height: number }
/** the smallest box around them all */
export function planBounds(boxes: readonly Box[]): Box | undefined {
  if (!boxes.length) return undefined;
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** room kept between the batch and what is already there */
const MARGIN = 40;
const STEP = 80;
const RINGS = 40;

const clear = (b: Box, existing: readonly Box[]) => existing.every((e) =>
  b.x >= e.x + e.width + MARGIN || e.x >= b.x + b.width + MARGIN || b.y >= e.y + e.height + MARGIN || e.y >= b.y + b.height + MARGIN);

/**
 * How far to move the batch (its items' boxes) so it sits in free room: centred in the view when that is free, else
 * the nearest free place around the view's centre, else to the right of everything.
 */
export function layoutPlan(items: readonly Box[], existing: readonly Box[], view: Box): { dx: number; dy: number } {
  const bounds = planBounds(items);
  if (!bounds) return { dx: 0, dy: 0 };
  const cx = view.x + view.width / 2 - bounds.width / 2;
  const cy = view.y + view.height / 2 - bounds.height / 2;
  const at = (x: number, y: number) => ({ dx: Math.round(x - bounds.x), dy: Math.round(y - bounds.y) });
  if (clear({ ...bounds, x: cx, y: cy }, existing)) return at(cx, cy);
  for (let ring = 1; ring <= RINGS; ring++) {
    let best: { x: number; y: number; d: number } | undefined;
    for (let i = -ring; i <= ring; i++) {
      for (const [gx, gy] of [[i, -ring], [i, ring], [-ring, i], [ring, i]] as const) {
        const x = cx + gx * STEP;
        const y = cy + gy * STEP;
        const d = Math.hypot(x - cx, y - cy);
        if ((!best || d < best.d) && clear({ ...bounds, x, y }, existing)) best = { x, y, d };
      }
    }
    if (best) return at(best.x, best.y);
  }
  const right = Math.max(...existing.map((e) => e.x + e.width));
  return at(right + MARGIN * 2, cy);
}
