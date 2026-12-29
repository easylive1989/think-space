import { describe, it, expect } from "vitest";
import { READER_SIDE_COLUMN, clampEdgeWidth, readEdgeWidth, saveEdgeWidth } from "../src/shell/edge-width";

const store = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

describe("columns at the right of the article", () => {
  it("start at their own width, and keep what was dragged", () => {
    expect(readEdgeWidth(READER_SIDE_COLUMN, store())).toBe(280);
    expect(readEdgeWidth(READER_SIDE_COLUMN, store({ [READER_SIDE_COLUMN.key]: "480" }))).toBe(480);
    expect(readEdgeWidth(READER_SIDE_COLUMN, store({ [READER_SIDE_COLUMN.key]: "nonsense" }))).toBe(280);
    expect(readEdgeWidth(READER_SIDE_COLUMN, store({ [READER_SIDE_COLUMN.key]: "9000" }))).toBe(560);
    expect(readEdgeWidth(READER_SIDE_COLUMN, { getItem: () => { throw new Error("private"); } })).toBe(280);
  });

  it("stay within their bounds and what the article leaves them", () => {
    expect(clampEdgeWidth(READER_SIDE_COLUMN, 100)).toBe(220);
    expect(clampEdgeWidth(READER_SIDE_COLUMN, 1000)).toBe(560);
    expect(clampEdgeWidth(READER_SIDE_COLUMN, 500, 400.4)).toBe(400);
  });

  it("forget a width put back to the start", () => {
    const s = store();
    saveEdgeWidth(READER_SIDE_COLUMN, s, 500);
    expect(s.m.get(READER_SIDE_COLUMN.key)).toBe("500");
    saveEdgeWidth(READER_SIDE_COLUMN, s, 280);
    expect(s.m.has(READER_SIDE_COLUMN.key)).toBe(false);
  });
});
