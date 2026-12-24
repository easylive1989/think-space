import { describe, expect, it } from "vitest";
import { rememberSideFolded, sideFolded } from "../src/reader/side-fold";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe("side fold", () => {
  it("is shown until folded", () => {
    expect(sideFolded(memory())).toBe(false);
    expect(sideFolded(null)).toBe(false);
  });
  it("keeps the choice", () => {
    const s = memory();
    rememberSideFolded(s, true);
    expect(sideFolded(s)).toBe(true);
    rememberSideFolded(s, false);
    expect(sideFolded(s)).toBe(false);
  });
  it("survives storage that throws", () => {
    const broken = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); }, removeItem: () => { throw new Error("no"); } };
    expect(sideFolded(broken)).toBe(false);
    expect(() => rememberSideFolded(broken, true)).not.toThrow();
  });
});
