import { describe, expect, it } from "vitest";
import { layoutPlan, planBounds, type Box } from "../src/canvas-plan";

const box = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height });
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const moved = (b: Box, d: { dx: number; dy: number }) => ({ ...b, x: b.x + d.dx, y: b.y + d.dy });

describe("where a batch goes on a whiteboard", () => {
  it("bounds the items that have a place", () => {
    expect(planBounds([box(0, 0, 100, 50), box(200, 100, 50, 50)])).toEqual(box(0, 0, 250, 150));
    expect(planBounds([])).toBeUndefined();
  });

  it("centres the batch in view when the view is empty", () => {
    const items = [box(0, 0, 200, 100)];
    const d = layoutPlan(items, [], box(1000, 500, 800, 600));
    expect(moved(items[0]!, d)).toEqual(box(1300, 750, 200, 100));
  });

  it("keeps clear of what is already there", () => {
    const items = [box(0, 0, 200, 200), box(240, 0, 200, 200)];
    const existing = [box(1100, 600, 600, 400)];
    const view = box(1000, 500, 800, 600);
    const d = layoutPlan(items, existing, view);
    for (const b of items) for (const e of existing) expect(overlaps(moved(b, d), e)).toBe(false);
  });

  it("stays near the view when the view is full", () => {
    const view = box(0, 0, 800, 600);
    const existing = [box(-100, -100, 1000, 800)];
    const items = [box(0, 0, 300, 200)];
    const d = layoutPlan(items, existing, view);
    const placed = moved(items[0]!, d);
    expect(overlaps(placed, existing[0]!)).toBe(false);
    // right beside what fills the view, not far away
    expect(Math.abs(placed.x - 400) + Math.abs(placed.y - 300)).toBeLessThan(2000);
  });

  it("goes to the right of everything when nothing near is free", () => {
    const view = box(0, 0, 800, 600);
    const existing = [box(-20000, -20000, 40000, 40000)];
    const d = layoutPlan([box(0, 0, 100, 100)], existing, view);
    expect(moved(box(0, 0, 100, 100), d).x).toBeGreaterThanOrEqual(20000);
  });
});
