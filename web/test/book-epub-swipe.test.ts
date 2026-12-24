import { describe, expect, it } from "vitest";
import { SWIPE_TURN, swipeVelocity } from "../src/books/epub-swipe";

const size = 400;
/** where foliate-js's snap lands for a velocity: the page under the middle of the screen after it is carried on */
const landsOn = (start: number, velocity: number, rtl = false) =>
  Math.floor((start + size / 2 + velocity * (rtl ? -size : size)) / size);

describe("swipeVelocity", () => {
  it("turns forward once the page has moved past SWIPE_TURN of its width, even let go slowly", () => {
    const start = 800 + size * (SWIPE_TURN + 0.02);
    const v = swipeVelocity({ from: 800, start, size, velocity: 0, rtl: false });
    expect(landsOn(start, v)).toBe(3);
  });

  it("turns back the same way", () => {
    const start = 800 - size * (SWIPE_TURN + 0.02);
    const v = swipeVelocity({ from: 800, start, size, velocity: 0, rtl: false });
    expect(landsOn(start, v)).toBe(1);
  });

  it("leaves a small move alone: the page goes back to where it was", () => {
    const start = 800 + size * (SWIPE_TURN - 0.05);
    const v = swipeVelocity({ from: 800, start, size, velocity: 0, rtl: false });
    expect(v).toBe(0);
    expect(landsOn(start, v)).toBe(2);
  });

  it("speaks foliate-js's velocity in a right-to-left book", () => {
    const start = 800 + size * (SWIPE_TURN + 0.02);
    const v = swipeVelocity({ from: 800, start, size, velocity: 0, rtl: true });
    expect(landsOn(start, v, true)).toBe(3);
  });

  it("keeps a flick that already goes on to the page", () => {
    const start = 800 + size * 0.3;
    expect(swipeVelocity({ from: 800, start, size, velocity: 2, rtl: false })).toBe(2);
  });

  it("keeps a flick back against the move: the reader changed their mind", () => {
    const start = 800 + size * 0.3;
    expect(swipeVelocity({ from: 800, start, size, velocity: -1, rtl: false })).toBe(-1);
  });

  it("counts the move from the page it began on, even when the finger caught a page still sliding", () => {
    const start = 800 + size * (SWIPE_TURN + 0.02);
    const v = swipeVelocity({ from: 790, start, size, velocity: 0, rtl: false });
    expect(landsOn(start, v)).toBe(3);
  });
});
