import { describe, expect, it } from "vitest";
import { htmlText } from "../src/html-text";

describe("an HTML article's text", () => {
  it("is its words, a block a line, without style sheets, tags or attributes", () => {
    const html = '<style>h1 { color: red } .x > p {}</style><header class="mast"><h1>日報</h1></header>'
      + '<section><h2 style="font-size: 2rem">台積電 &amp; AI</h2><p>營收 &lt;新高&gt; <a href="https://e.com/x" target="_blank">原文</a></p>'
      + '<img src="https://e.com/a.jpg" alt="圖"></section><ul><li>一&#12290;</li><li>&#x4E8C;&nbsp;二</li></ul>';
    expect(htmlText(html)).toBe("日報\n台積電 & AI\n營收 <新高> 原文\n一。\n二 二");
  });

  it("is empty for a page of nothing but style", () => {
    expect(htmlText("<style>p{}</style>")).toBe("");
  });
});
