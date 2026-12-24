import { describe, it, expect } from "vitest";
import { FITTED, MAX_PINCH, panBy, scrollToKeep, zoomAround } from "../src/books/picture-gesture";

describe("zoomAround", () => {
  it("scales around the middle without moving it", () => {
    expect(zoomAround(FITTED, 2, 0, 0)).toEqual({ scale: 2, x: 0, y: 0 });
  });

  it("keeps the point under the fingers where it is", () => {
    const z = zoomAround(FITTED, 2, 100, 50);
    // the point 100,50 from the middle is at x + scale * 100, y + scale * 50 once scaled: still 100,50
    expect([z.x + 2 * 100, z.y + 2 * 50]).toEqual([100, 50]);
    expect(z).toEqual({ scale: 2, x: -100, y: -50 });
  });

  it("stays between fitted and the most it can be, and is in the middle again once fitted", () => {
    expect(zoomAround({ scale: 4, x: 30, y: 30 }, 10, 0, 0).scale).toBe(MAX_PINCH);
    expect(zoomAround({ scale: 2, x: 30, y: -10 }, 0.2, 5, 5)).toEqual(FITTED);
  });
});

describe("panBy", () => {
  it("moves a zoomed picture, as far as it still covers the middle", () => {
    expect(panBy({ scale: 2, x: 0, y: 0 }, 40, -20, 300, 200)).toEqual({ scale: 2, x: 40, y: -20 });
    expect(panBy({ scale: 2, x: 0, y: 0 }, 900, -900, 300, 200)).toEqual({ scale: 2, x: 300, y: -200 });
  });

  it("leaves a fitted picture where it is", () => {
    expect(panBy(FITTED, 40, 40, 300, 200)).toBe(FITTED);
  });
});

describe("scrollToKeep", () => {
  it("scrolls so the point clicked is under the pointer at the picture's own size", () => {
    expect(scrollToKeep(0.75, 0.5, { width: 2400, height: 1200 }, { x: 1000, y: 450 }, { left: 32, top: 56 }))
      .toEqual({ left: 32 + 1800 - 1000, top: 56 + 600 - 450 });
  });

  it("never scrolls before the start", () => {
    expect(scrollToKeep(0, 0, { width: 2400, height: 1200 }, { x: 500, y: 400 }, { left: 32, top: 56 })).toEqual({ left: 0, top: 0 });
  });
});
