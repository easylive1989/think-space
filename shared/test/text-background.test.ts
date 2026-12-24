import { describe, it, expect } from "vitest";
import { BACKGROUND_RE, backgroundsAsText, colorsAsText, plainText, safeBackgroundText, styledRuns } from "../src";

const spans = (s: string) => [...s.matchAll(BACKGROUND_RE)].map((m) => [m[1], m[2]]);

describe("text backgrounds", () => {
  it("finds spans with a background, colors and mentions inside included", () => {
    expect(spans("=={yellow}重點==在這")).toEqual([["yellow", "重點"]]);
    expect(spans("=={green}{{red|**很重要**}} 見 [[abc|第三章]]== 與 =={gray}x=="))
      .toEqual([["green", "{{red|**很重要**}} 見 [[abc|第三章]]"], ["gray", "x"]]);
  });

  it("sits inside a colored span too", () => {
    expect(colorsAsText("{{red|=={pink}x==}}")).toBe("x");
    expect(colorsAsText("=={pink}{{red|x}}==")).toBe("x");
  });

  it("ignores unknown colors, empty spans, spans across lines and a bare ==", () => {
    expect(spans("=={foo}x== =={Yellow}x== =={yellow}== =={yellow}a\nb== a == b ==x==")).toEqual([]);
  });

  it("drops the markers but keeps the words", () => {
    expect(backgroundsAsText("=={blue}[[abc|第三章]]==")).toBe("[[abc|第三章]]");
    expect(plainText("=={blue}見 [[abc|第三章]]==")).toBe("見 第三章");
  });

  it("makes words that would end the span early full width", () => {
    expect(safeBackgroundText("a==b=")).toBe("a＝＝b＝");
    const written = `=={yellow}${safeBackgroundText("x == y =")}==`;
    expect(spans(written)).toEqual([["yellow", "x ＝＝ y ＝"]]);
  });
});

describe("styledRuns", () => {
  it("reads colors and backgrounds, one inside the other either way", () => {
    expect(styledRuns("a=={pink}b{{red|c}}==d{{blue|=={gray}e==f}}")).toEqual([
      { text: "a" }, { text: "b", background: "pink" }, { text: "c", color: "red", background: "pink" }, { text: "d" },
      { text: "e", color: "blue", background: "gray" }, { text: "f", color: "blue" },
    ]);
  });

  it("leaves unknown markers as they are", () => {
    expect(styledRuns("=={foo}x== {{foo|y}}")).toEqual([{ text: "=={foo}x== {{foo|y}}" }]);
  });
});
