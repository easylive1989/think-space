import { describe, expect, it } from "vitest";
import { cleanSvg } from "../src/infrastructure/web/svg-clean";

describe("cleaning an SVG the model drew", () => {
  it("keeps plain drawing", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" width="100" height="50">
      <defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs>
      <rect x="1" y="2" width="30" height="20" fill="url(#g)" stroke="#333" rx="4"/>
      <text x="5" y="40" font-size="12" text-anchor="start">中文 &amp; &lt;字&gt;</text>
      <path d="M0 0 L10 10" marker-end="url(#m)"/><use href="#g"/></svg>`;
    const out = cleanSvg(svg)!;
    expect(out).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(out).toContain('viewBox="0 0 100 50"');
    expect(out).toContain('<rect x="1" y="2" width="30" height="20" fill="url(#g)" stroke="#333" rx="4"/>');
    expect(out).toContain("中文 &amp; &lt;字&gt;");
    expect(out).toContain('marker-end="url(#m)"');
    expect(out).toContain('<use href="#g"/>');
    expect(out).toContain('<stop offset="0" stop-color="#fff"/>');
  });

  it("takes out scripts, foreign content, styles and handlers", () => {
    const out = cleanSvg(`<svg><script>alert(1)</script><foreignObject><div>x</div></foreignObject>
      <style>@import url(http://evil)</style><rect onload="alert(1)" onclick="x" width="5"/>
      <a href="javascript:alert(1)"><circle r="3"/></a><iframe src="x"/></svg>`)!;
    for (const bad of ["script", "alert", "foreignObject", "style", "onload", "onclick", "javascript", "iframe", "<a"]) {
      expect(out).not.toContain(bad);
    }
    expect(out).toContain('<rect width="5"/>');
  });

  it("takes out anything that reaches outside the picture", () => {
    const out = cleanSvg(`<svg><image href="http://evil/x.png"/><use xlink:href="http://evil/s.svg#a"/>
      <use href="#ok"/><rect fill="url(http://evil/p)" style="fill:url(https://evil)"/><rect style="fill: red"/></svg>`)!;
    expect(out).not.toContain("evil");
    expect(out).not.toContain("<image");
    expect(out).toContain('<use href="#ok"/>');
    expect(out).toContain('<rect style="fill: red"/>');
  });

  it("leaves out what is too deep, too repeated, or escaped in CSS", () => {
    const deep = `<svg>${"<g>".repeat(40_000)}<rect/>${"</g>".repeat(40_000)}</svg>`;
    expect(() => cleanSvg(deep)).not.toThrow();
    expect(cleanSvg(deep) ?? "").not.toContain("<rect");
    const uses = cleanSvg(`<svg><rect id="a"/>${'<use href="#a"/>'.repeat(60)}</svg>`)!;
    expect(uses.match(/<use/g)).toHaveLength(50);
    expect(cleanSvg('<svg><rect style="fill:\\75 rl(http://evil/x)"/></svg>')).not.toContain("evil");
  });

  it("refuses what is not an SVG", () => {
    expect(cleanSvg("hello")).toBeNull();
    expect(cleanSvg("<html><body/></html>")).toBeNull();
    expect(cleanSvg("")).toBeNull();
  });
});
