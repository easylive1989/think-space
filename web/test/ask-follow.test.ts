import { describe, expect, it } from "vitest";
import { followsAfter } from "../src/ask/follow";

// 問 AI's conversation keeps its end in sight (docs/adr/0120-ask-follows-the-answer.md)
describe("whether a conversation follows its end after a scroll", () => {
  it("goes on when only what is below grew, however long the answer is", () => {
    expect(followsAfter(true, 500, { top: 500, height: 3000, view: 400 })).toBe(true);
  });
  it("stops when the owner scrolls up to read", () => {
    expect(followsAfter(true, 500, { top: 420, height: 900, view: 400 })).toBe(false);
  });
  it("does not begin by scrolling down part of the way", () => {
    expect(followsAfter(false, 100, { top: 300, height: 3000, view: 400 })).toBe(false);
  });
  it("begins again at the end", () => {
    expect(followsAfter(false, 100, { top: 480, height: 900, view: 400 })).toBe(true);
  });
  it("goes on when the conversation became shorter and its end moved up", () => {
    expect(followsAfter(true, 500, { top: 300, height: 700, view: 400 })).toBe(true);
  });
});
