import { describe, it, expect } from "vitest";
import { articleExcerpt, articleWords, pdfBody, pdfHasWords, pdfPages, pdfText } from "../src";

describe("a PDF article's words", () => {
  it("keeps each page's words, a form feed between pages, without control characters", () => {
    const body = pdfBody(["  第一頁\u0000的字 \n第二行 ", "", "Page three\t"]);
    expect(pdfPages(body)).toEqual(["第一頁 的字\n第二行", "", "Page three"]);
    expect(pdfText(body)).toBe("第一頁 的字\n第二行\n\nPage three");
  });

  it("tells a scan (no words) from a PDF with words", () => {
    expect(pdfHasWords(pdfBody(["", " "]))).toBe(false);
    expect(pdfHasWords(pdfBody(["", "字"]))).toBe(true);
    expect(pdfPages("")).toEqual([]);
  });

  it("is read as its words, never as markdown: no mention, no colour", () => {
    const body = pdfBody(["[[abc|名字]] 與 {{red|紅}} **粗**"]);
    expect(articleWords({ body, format: "pdf" })).toBe("[[abc|名字]] 與 {{red|紅}} **粗**");
    expect(articleExcerpt({ body: pdfBody(["研究摘要", "第二頁"]), format: "pdf" })).toBe("研究摘要 第二頁");
  });
});
