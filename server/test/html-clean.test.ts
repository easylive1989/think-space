import { describe, expect, it } from "vitest";
import { cleanHtml } from "../src/infrastructure/web/html-clean";
import { workerHtmlCleaner } from "../src/infrastructure/web/parse-worker";

describe("cleaning an HTML article", () => {
  it("keeps text, layout, style sheets and pictures", () => {
    const { html, title } = cleanHtml(`<!doctype html><html><head><meta charset="utf-8"><title>2026-11-18 日報</title>
      <style>body { font-family: serif } .lead > h2 { color: #222 }</style></head>
      <body><header class="mast"><h1>日報</h1></header>
      <section class="lead"><h2 style="font-size: 2rem">台積電 &amp; AI</h2><p>營收 &lt;新高&gt;</p>
      <img src="https://example.com/a.jpg" alt="圖" width="300"><a href="https://example.com/news">原文</a></section>
      <table><tr><td colspan="2">1</td></tr></table></body></html>`);
    expect(title).toBe("2026-11-18 日報");
    expect(html).toMatch(/^<style>body \{ font-family: serif \} \.lead > h2 \{ color: #222 \}<\/style>/);
    expect(html).toContain('<header class="mast"><h1>日報</h1></header>');
    expect(html).toContain('<h2 style="font-size: 2rem">台積電 &amp; AI</h2><p>營收 &lt;新高&gt;</p>');
    expect(html).toContain('<img src="https://example.com/a.jpg" alt="圖" width="300" loading="lazy" referrerpolicy="no-referrer">');
    expect(html).toContain('<a href="https://example.com/news" target="_blank" rel="noopener noreferrer">原文</a>');
    expect(html).toContain('<td colspan="2">1</td>');
    expect(html).not.toMatch(/<meta|<title|<html|<body|<head[\s>]/);
  });

  it("takes out anything that runs", () => {
    const { html } = cleanHtml(`<p onclick="steal()">a</p><script>alert(1)</script><img src="x.jpg" onerror="alert(2)">
      <img src="https://e.com/b.png" onerror="alert(3)"><a href="javascript:alert(4)">j</a><a href=" JaVaScRiPt:alert(5)">k</a>
      <iframe src="https://evil.example"></iframe><object data="x"></object><embed src="x"><form action="/api"><button>go</button></form>
      <svg onload="alert(6)"><script>alert(7)</script></svg><math><mi>x</mi></math><noscript><p>ns</p></noscript>
      <template><script>alert(8)</script></template><base href="https://evil.example/"><link rel="stylesheet" href="https://e.com/x.css">
      <meta http-equiv="refresh" content="0;url=https://evil.example">`);
    expect(html).not.toMatch(/script|alert|onclick|onerror|onload|javascript|iframe|object|embed|form|button|svg|math|noscript|template|base|link|meta/i);
    expect(html).toContain("<p>a</p>");
    expect(html).toContain('<img src="https://e.com/b.png" loading="lazy" referrerpolicy="no-referrer">');
    expect(html).toContain("<a>j</a>");
  });

  it("keeps what an unknown element holds, not the element", () => {
    expect(cleanHtml("<center><font color=red>紅</font></center>").html).toBe("紅");
  });

  it("keeps only pages and mail as links, and pictures from the web, the site, or inline", () => {
    const { html } = cleanHtml(`<a href="mailto:a@b.c">m</a><a href="/read/x">r</a><a href="#top">t</a>
      <img src="/api/files/abc/display"><img src="data:image/png;base64,AAAA"><img src="data:text/html,<script>">
      <img src="file:///etc/passwd">`);
    expect(html).toContain('<a href="mailto:a@b.c" target="_blank" rel="noopener noreferrer">m</a>');
    expect(html).toContain("<a>r</a>");
    expect(html).toContain("<a>t</a>");
    expect(html).toContain('<img src="/api/files/abc/display"');
    expect(html).toContain('<img src="data:image/png;base64,AAAA"');
    expect(html).not.toMatch(/data:text|file:/);
  });

  it("keeps no font or style sheet from elsewhere, nor CSS that could run or hide what it does", () => {
    const { html } = cleanHtml(`<style>@font-face { font-family: X; src: url(https://e.com/x.woff2) } p { color: red }</style>
      <style>@import url(https://e.com/x.css); h1 { color: blue }</style>
      <style>p { background: url(\\6A avascript:x) }</style>
      <p style="width: expression(alert(1))">e</p><p style="color: green">g</p>`);
    expect(html).toBe('<style>  p { color: red }</style>\n      \n      \n      <p>e</p><p style="color: green">g</p>');
  });

  it("never lets a style sheet end early", () => {
    const { html } = cleanHtml(`<style>p{}</style><p>x</p>`);
    expect(html).toBe("<style>p{}</style><p>x</p>");
    const tricky = cleanHtml(`<div title="</style><script>alert(1)</script>">a</div>`).html;
    // a font taken out leaves no two halves to join into what was looked for before
    expect(cleanHtml("<style><@font-face{}/style><img src=x onerror=alert(1)><script>alert(2)</script></style><p>x</p>").html).not.toMatch(/<\/style>\s*<(?:img|script)/i);
    expect(cleanHtml(`<style>@im@font-face{}port "https://e.com/x.css"; p{}</style>`).html).not.toMatch(/@import/i);
    expect(cleanHtml(`<style>@font-@font-face{}face{src:url(https://e.com/x)} p{}</style>`).html).not.toMatch(/@font-face/i);
    expect(tricky).toBe('<div title="&lt;/style&gt;&lt;script&gt;alert(1)&lt;/script&gt;">a</div>');
  });

  it("is named by its first heading when it has no title, and by nothing when it has neither", () => {
    expect(cleanHtml("<h1>  大 標題 </h1><h1>二</h1>").title).toBe("大 標題");
    expect(cleanHtml("<p>只有字</p>").title).toBeUndefined();
  });

  it("does not run out of stack on a deep page", () => {
    const deep = `${"<div>".repeat(5000)}x${"</div>".repeat(5000)}`;
    expect(() => cleanHtml(deep)).not.toThrow();
  });

  it("is cleaned in the parse worker", async () => {
    await expect(workerHtmlCleaner.clean("<p onclick=x()>a</p><script>1</script>")).resolves.toEqual({ html: "<p>a</p>" });
  });
});
