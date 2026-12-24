import { describe, it, expect } from "vitest";
import { shrinkAfter } from "../src/shell/tabs-shrink";

describe("shrinkAfter", () => {
  it("shrinks the tab bar as a page scrolls down, and makes it whole as it scrolls up", () => {
    expect(shrinkAfter(false, 100, 140)).toBe(true);
    expect(shrinkAfter(true, 400, 360)).toBe(false);
  });

  it("leaves it as it was for a small move either way", () => {
    expect(shrinkAfter(true, 300, 296)).toBe(true);
    expect(shrinkAfter(false, 300, 305)).toBe(false);
  });

  it("is whole near the top, however it got there", () => {
    expect(shrinkAfter(true, 30, 40)).toBe(false);
    expect(shrinkAfter(false, 0, 40)).toBe(false);
  });
});
