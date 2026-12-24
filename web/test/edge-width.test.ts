import { describe, it, expect } from "vitest";
import { AGENT_COLUMN, READER_SIDE_COLUMN, clampEdgeWidth, readEdgeWidth, saveEdgeWidth } from "../src/shell/edge-width";

const store = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

describe("columns at the right of the article", () => {
  it("start at their own width, and keep what was dragged", () => {
    expect(readEdgeWidth(AGENT_COLUMN, store())).toBe(400);
    expect(readEdgeWidth(READER_SIDE_COLUMN, store())).toBe(280);
    expect(readEdgeWidth(AGENT_COLUMN, store({ [AGENT_COLUMN.key]: "560" }))).toBe(560);
    expect(readEdgeWidth(AGENT_COLUMN, store({ [AGENT_COLUMN.key]: "nonsense" }))).toBe(400);
    expect(readEdgeWidth(AGENT_COLUMN, store({ [AGENT_COLUMN.key]: "9000" }))).toBe(800);
    expect(readEdgeWidth(AGENT_COLUMN, { getItem: () => { throw new Error("private"); } })).toBe(400);
  });

  it("stay within their bounds and what the article leaves them", () => {
    expect(clampEdgeWidth(AGENT_COLUMN, 100)).toBe(320);
    expect(clampEdgeWidth(AGENT_COLUMN, 1000)).toBe(800);
    expect(clampEdgeWidth(AGENT_COLUMN, 700, 600.4)).toBe(600);
    expect(clampEdgeWidth(READER_SIDE_COLUMN, 100)).toBe(220);
  });

  it("forget a width put back to the start", () => {
    const s = store();
    saveEdgeWidth(AGENT_COLUMN, s, 500);
    expect(s.m.get(AGENT_COLUMN.key)).toBe("500");
    saveEdgeWidth(AGENT_COLUMN, s, 400);
    expect(s.m.has(AGENT_COLUMN.key)).toBe(false);
  });
});
