import { describe, expect, it } from "vitest";
import { rememberVideoFolded, videoFolded } from "../src/reader/video-fold";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe("video fold", () => {
  it("is shown until folded", () => {
    expect(videoFolded(memory())).toBe(false);
    expect(videoFolded(null)).toBe(false);
  });
  it("keeps the choice", () => {
    const s = memory();
    rememberVideoFolded(s, true);
    expect(videoFolded(s)).toBe(true);
    rememberVideoFolded(s, false);
    expect(videoFolded(s)).toBe(false);
  });
  it("survives storage that throws", () => {
    const broken = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); }, removeItem: () => { throw new Error("no"); } };
    expect(videoFolded(broken)).toBe(false);
    expect(() => rememberVideoFolded(broken, true)).not.toThrow();
  });
});
