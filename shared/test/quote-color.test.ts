import { describe, it, expect } from "vitest";
import { QUOTE_COLORS, quoteColorOf, quoteMark, QUOTE_MARK_RE } from "../src";

describe("quote colors", () => {
  it("are GitHub's five alerts, in the picker's order", () => {
    expect(QUOTE_COLORS).toEqual(["blue", "green", "purple", "yellow", "red"]);
    expect(QUOTE_COLORS.map(quoteMark)).toEqual(["[!NOTE]", "[!TIP]", "[!IMPORTANT]", "[!WARNING]", "[!CAUTION]"]);
  });

  it("reads a marker alone on its line, in any case, spaces around", () => {
    expect(quoteColorOf("[!NOTE]")).toBe("blue");
    expect(quoteColorOf("  [!caution]  ")).toBe("red");
    expect(quoteColorOf("[!Tip]")).toBe("green");
  });

  it("is not a marker with words after it, or a name it does not know", () => {
    expect(quoteColorOf("[!NOTE] 文字")).toBeNull();
    expect(quoteColorOf("[!INFO]")).toBeNull();
    expect(quoteColorOf("NOTE")).toBeNull();
    expect(quoteColorOf("")).toBeNull();
  });

  it("finds a quote's marker line in markdown", () => {
    expect("> [!WARNING]\n> 小心".match(QUOTE_MARK_RE)?.[0]).toBe("> [!WARNING]");
    expect("> 一般 [!WARNING]".match(QUOTE_MARK_RE)).toBeNull();
  });
});
