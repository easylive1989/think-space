import { describe, expect, it } from "vitest";
import { hasMath, inlineMathAt, mathBlockAt, unwrapMath } from "../src/math";

describe("inline math", () => {
  it("reads $…$ at the start", () => {
    expect(inlineMathAt("$\\sqrt{a}$ 是根號")).toEqual({ raw: "$\\sqrt{a}$", tex: "\\sqrt{a}" });
    expect(inlineMathAt("$x$")).toEqual({ raw: "$x$", tex: "x" });
    expect(inlineMathAt("$a \\$ b$")).toEqual({ raw: "$a \\$ b$", tex: "a \\$ b" });
  });
  it("is not money or loose dollars", () => {
    expect(inlineMathAt("$100 和 $200")).toBeNull();
    expect(inlineMathAt("$ x$")).toBeNull();
    expect(inlineMathAt("$x $")).toBeNull();
    expect(inlineMathAt("$x$5")).toBeNull();
    expect(inlineMathAt("$$")).toBeNull();
    expect(inlineMathAt("$a\nb$")).toBeNull();
    expect(inlineMathAt("x $a$")).toBeNull();
    expect(inlineMathAt("$200，程式 `$x$`")).toBeNull();
  });
  it("is linear on many dollars", () => {
    const long = "$a ".repeat(50_000);
    const t = Date.now();
    expect(inlineMathAt(long)).toBeNull();
    expect(Date.now() - t).toBeLessThan(500);
  });
});

describe("block math", () => {
  it("reads $$…$$ on one line or several", () => {
    expect(mathBlockAt("$$\\frac{1}{2}$$\nnext")).toEqual({ raw: "$$\\frac{1}{2}$$\n", tex: "\\frac{1}{2}" });
    expect(mathBlockAt("$$\na+b\n= c\n$$")).toEqual({ raw: "$$\na+b\n= c\n$$", tex: "a+b\n= c" });
  });
  it("needs a closing $$ ending its line, and something inside", () => {
    expect(mathBlockAt("$$a$$ and more")).toBeNull();
    expect(mathBlockAt("$$\n\n$$")).toBeNull();
    expect(mathBlockAt("$$ never closed")).toBeNull();
    expect(mathBlockAt("text $$a$$")).toBeNull();
  });
});

describe("hasMath", () => {
  it("finds a formula anywhere", () => {
    expect(hasMath("文字 $\\sqrt{a}$ 文字")).toBe(true);
    expect(hasMath("a\n$$\nx\n$$")).toBe(true);
    expect(hasMath("$100 和 $200")).toBe(false);
    expect(hasMath("沒有")).toBe(false);
  });
});

describe("unwrapMath (the 公式 box)", () => {
  it("takes LaTeX typed with its dollars without them", () => {
    expect(unwrapMath("$SE = \\frac{s}{\\sqrt{n}}$")).toEqual({ tex: "SE = \\frac{s}{\\sqrt{n}}" });
    expect(unwrapMath(" $$\\sqrt{a}$$ ")).toEqual({ tex: "\\sqrt{a}", display: true });
    expect(unwrapMath("$$\na+b\n$$")).toEqual({ tex: "a+b", display: true });
  });
  it("leaves LaTeX without dollars, and dollars with nothing inside, as typed", () => {
    expect(unwrapMath(" \\sqrt{a} ")).toEqual({ tex: "\\sqrt{a}" });
    expect(unwrapMath("$")).toEqual({ tex: "$" });
    expect(unwrapMath("$$")).toEqual({ tex: "$$" });
    expect(unwrapMath("$$$$")).toEqual({ tex: "$$$$" });
    expect(unwrapMath("a\\$")).toEqual({ tex: "a\\$" });
  });
});
