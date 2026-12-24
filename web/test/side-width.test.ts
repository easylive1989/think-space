import { describe, it, expect } from "vitest";
import { clampSideWidth, readSideWidth, saveSideWidth, DEFAULT_SIDE_WIDTH, SIDE_WIDTH_KEY } from "../src/shell/side-width";

const store = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

describe("side column width", () => {
  it("is 240px until dragged, and what was dragged after", () => {
    expect(readSideWidth(store())).toBe(DEFAULT_SIDE_WIDTH);
    expect(readSideWidth(store({ [SIDE_WIDTH_KEY]: "320" }))).toBe(320);
    expect(readSideWidth(store({ [SIDE_WIDTH_KEY]: "nonsense" }))).toBe(DEFAULT_SIDE_WIDTH);
    expect(readSideWidth(store({ [SIDE_WIDTH_KEY]: "9000" }))).toBe(480);
    expect(readSideWidth(null)).toBe(DEFAULT_SIDE_WIDTH);
    const broken = { getItem: () => { throw new Error("private"); } };
    expect(readSideWidth(broken)).toBe(DEFAULT_SIDE_WIDTH);
  });

  it("keeps 180–480px and leaves the page 560px beside the ribbon", () => {
    expect(clampSideWidth(100, 1440)).toBe(180);
    expect(clampSideWidth(300.4, 1440)).toBe(300);
    expect(clampSideWidth(700, 1440)).toBe(480);
    expect(clampSideWidth(470, 1024)).toBe(400);
  });

  it("forgets the width put back to 240px", () => {
    const s = store();
    saveSideWidth(s, 333);
    expect(s.m.get(SIDE_WIDTH_KEY)).toBe("333");
    saveSideWidth(s, DEFAULT_SIDE_WIDTH);
    expect(s.m.has(SIDE_WIDTH_KEY)).toBe(false);
  });
});
