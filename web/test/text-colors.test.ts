import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { TEXT_COLORS } from "@think/shared";
import { TEXT_COLOR_HEX } from "../src/cards/text-colors";
import { STICKY_COLORS } from "../src/canvas/new-card";

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe("text colors", () => {
  it("has a shade for every color in the palette", () => {
    expect(Object.keys(TEXT_COLOR_HEX)).toEqual([...TEXT_COLORS]);
  });

  // body-text contrast on white; the pastel stickies (light blue the darkest) only reach the large-text level
  it("stays readable on white and on every sticky color", () => {
    for (const [name, hex] of Object.entries(TEXT_COLOR_HEX)) {
      expect(contrast(hex, "#ffffff"), `${name} on white`).toBeGreaterThanOrEqual(4.5);
      for (const bg of STICKY_COLORS) expect(contrast(hex, bg), `${name} on ${bg}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("styles each color with the same shade", () => {
    const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
    for (const [name, hex] of Object.entries(TEXT_COLOR_HEX)) {
      expect(css).toContain(`.card .tc-${name}, .article-body .tc-${name} { color: ${hex}; }`);
    }
  });
});

describe("text color pickers", () => {
  it("offer 紅橙黃綠藍靛紫, then the default", async () => {
    const { PICKER_TEXT_COLORS } = await import("@think/shared");
    const { TEXT_COLOR_NAMES } = await import("../src/cards/text-colors");
    expect(PICKER_TEXT_COLORS.map((c) => TEXT_COLOR_NAMES[c]).join("")).toBe("紅橙黃綠藍靛紫");
  });
});
