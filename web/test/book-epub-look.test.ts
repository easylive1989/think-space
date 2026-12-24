import { describe, it, expect } from "vitest";
import { DEFAULT_LOOK, FONT_SIZES, fontStep, lookCss, readLook, saveLook } from "../src/books/epub-look";

const store = (initial: Record<string, string> = {}) => {
  const items = new Map(Object.entries(initial));
  return { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), items };
};

describe("readLook / saveLook", () => {
  it("starts at 100% on a light page", () => {
    expect(readLook(store())).toEqual({ fontSize: 100, theme: "light" });
    expect(DEFAULT_LOOK).toEqual({ fontSize: 100, theme: "light" });
  });

  it("keeps the reader's choice on this device", () => {
    const s = store();
    saveLook(s, { fontSize: 135, theme: "dark" });
    expect(readLook(s)).toEqual({ fontSize: 135, theme: "dark" });
  });

  it("forgets what it cannot use", () => {
    expect(readLook(store({ "think.epubLook": "{not json" }))).toEqual(DEFAULT_LOOK);
    expect(readLook(store({ "think.epubLook": JSON.stringify({ fontSize: 9999, theme: "neon" }) }))).toEqual(DEFAULT_LOOK);
    expect(readLook(store({ "think.epubLook": JSON.stringify({ fontSize: 120, theme: "neon" }) }))).toEqual({ fontSize: 120, theme: "light" });
    expect(readLook(store({ "think.epubLook": JSON.stringify({ theme: "sepia" }) }))).toEqual({ fontSize: 100, theme: "sepia" });
  });

  it("does without storage (a private window)", () => {
    const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(readLook(broken)).toEqual(DEFAULT_LOOK);
    expect(() => saveLook(broken, { fontSize: 120, theme: "dark" })).not.toThrow();
    expect(readLook(null)).toEqual(DEFAULT_LOOK);
  });
});

describe("fontStep", () => {
  it("goes a step bigger or smaller, and stops at the ends", () => {
    expect(fontStep(100, 1)).toBe(110);
    expect(fontStep(100, -1)).toBe(90);
    expect(fontStep(FONT_SIZES.at(-1)!, 1)).toBe(FONT_SIZES.at(-1));
    expect(fontStep(FONT_SIZES[0]!, -1)).toBe(FONT_SIZES[0]);
  });

  it("goes from a size between steps to the next one", () => {
    expect(fontStep(105, 1)).toBe(110);
    expect(fontStep(105, -1)).toBe(100);
  });
});

describe("lookCss", () => {
  it("sets the size of the book's text", () => {
    expect(lookCss({ fontSize: 120, theme: "light" })).toContain("font-size: 120% !important");
  });

  it("leaves a light book's own colours, and paints a sepia or dark one", () => {
    expect(lookCss({ fontSize: 100, theme: "light" })).not.toMatch(/[{;]\s*color:/);
    const dark = lookCss({ fontSize: 100, theme: "dark" });
    expect(dark).toContain("color-scheme: dark");
    expect(dark).toMatch(/html, body \{[^}]*color: #/);
    expect(lookCss({ fontSize: 100, theme: "sepia" })).toMatch(/html, body \{[^}]*color: #/);
  });

  it("paints the page, and the space around it, in the theme's colour", () => {
    expect(lookCss({ fontSize: 100, theme: "light" })).toContain("--theme-bg-color: #ffffff");
    const dark = lookCss({ fontSize: 100, theme: "dark" });
    expect(dark).toContain("--theme-bg-color: #1c1c1e");
    expect(dark).toMatch(/html \{[^}]*background: #1c1c1e !important/);
  });
});
