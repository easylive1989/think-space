import { describe, it, expect } from "vitest";
import { COLOR_RE, colorsAsText, plainText, safeColoredText, safeMentionLabel } from "../src";

const spans = (s: string) => [...s.matchAll(COLOR_RE)].map((m) => [m[1], m[2]]);

describe("text colors", () => {
  it("finds colored spans, mentions and markdown included", () => {
    expect(spans("{{red|股票市場}}表現不佳")).toEqual([["red", "股票市場"]]);
    expect(spans("{{blue|**很重要** 見 [[abc|第三章]]}} 與 {{green|x}}"))
      .toEqual([["blue", "**很重要** 見 [[abc|第三章]]"], ["green", "x"]]);
  });

  it("reads the escaped separator of a table cell", () => {
    expect(spans("| {{red\\|格}} |")).toEqual([["red", "格"]]);
  });

  it("ignores unknown colors, empty spans and spans across lines", () => {
    expect(spans("{{foo|x}} {{Red|x}} {{red|}} {{red|a\nb}}")).toEqual([]);
    expect(spans("{{red|}} {{ red|x}}")).toEqual([]);
  });

  it("drops the markers but keeps the words", () => {
    expect(colorsAsText("{{red|[[abc|第三章]]}}")).toBe("[[abc|第三章]]");
    expect(colorsAsText("{{red|股票市場}}表現{{foo|x}}")).toBe("股票市場表現{{foo|x}}");
  });

  it("reads mentions as their names too", () => {
    expect(plainText("{{red|見 [[abc|第三章]]}}")).toBe("見 第三章");
  });

  it("keeps a mention's label from ending a colored span around it", () => {
    expect(safeMentionLabel("a}}b")).toBe("a｝｝b");
  });

  it("makes span contents unable to end the span early", () => {
    expect(safeColoredText("a}}b")).toBe("a｝｝b");
    // a closing brace right before the span's own `}}` would end it one character early
    expect(safeColoredText("a}")).toBe("a｝");
  });
});
