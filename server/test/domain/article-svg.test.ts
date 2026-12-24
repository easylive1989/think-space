import { describe, expect, it } from "vitest";
import { sizedSvg } from "../../src/domain/article-svg";

describe("AI 生成's SVG pictures", () => {
  it("sizes the picture to its shape, keeping or adding its viewBox", () => {
    expect(sizedSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20" width="3" height="2"><rect/></svg>', "wide"))
      .toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20" width="1200" height="800"><rect/></svg>');
    expect(sizedSvg('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect/></svg>', "square"))
      .toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200" width="1000" height="1000"><rect/></svg>');
    expect(sizedSvg('<svg xmlns="http://www.w3.org/2000/svg" width="10%"/>', "tall"))
      .toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1200" width="800" height="1200"/>');
  });

  it("with no shape, keeps the picture's own proportions, its long side 1200", () => {
    expect(sizedSvg('<svg viewBox="0 0 600 310"><rect/></svg>')).toBe('<svg viewBox="0 0 600 310" width="1200" height="620"><rect/></svg>');
    expect(sizedSvg('<svg width="90" height="160"><rect/></svg>')).toBe('<svg viewBox="0 0 90 160" width="675" height="1200"><rect/></svg>');
    expect(sizedSvg("<svg><rect/></svg>")).toBe('<svg viewBox="0 0 1200 800" width="1200" height="800"><rect/></svg>');
    expect(sizedSvg('<svg viewBox="0 0 -1 0"><rect/></svg>')).toBe('<svg viewBox="0 0 -1 0" width="1200" height="800"><rect/></svg>');
  });
});
