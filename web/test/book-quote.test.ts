import { describe, it, expect } from "vitest";
import { cleanEpubQuote, cleanPdfQuote } from "../src/books/quote";

describe("cleanPdfQuote", () => {
  it("joins Chinese broken across a PDF's lines, without a space", () => {
    expect(cleanPdfQuote("認知偏誤會讓我們\n高估自己的判斷。\n系統一快速直覺")).toBe("認知偏誤會讓我們高估自己的判斷。系統一快速直覺");
    // the line's last character or the next one's first is Chinese: no space either
    expect(cleanPdfQuote("標記\n4。")).toBe("標記4。");
    expect(cleanPdfQuote("讀了 Kahneman\n的書")).toBe("讀了 Kahneman的書");
  });

  it("joins other text with a space, as it was wrapped", () => {
    expect(cleanPdfQuote("Thinking, fast\nand slow")).toBe("Thinking, fast and slow");
    expect(cleanPdfQuote("one  \n  two\r\nthree")).toBe("one two three");
  });

  it("drops the spaces a PDF puts between Chinese characters, and keeps the others", () => {
    expect(cleanPdfQuote("系 統 一 快速")).toBe("系統一快速");
    expect(cleanPdfQuote("第 4 頁")).toBe("第 4 頁");
    expect(cleanPdfQuote("a   b\tc")).toBe("a b c");
  });

  it("keeps paragraphs apart", () => {
    expect(cleanPdfQuote("第一段\n接著\n\n\n第二段")).toBe("第一段接著\n\n第二段");
  });

  it("is empty for a selection of nothing but space", () => {
    expect(cleanPdfQuote(" \n\t ")).toBe("");
  });
});


describe("cleanEpubQuote", () => {
  it("keeps a selection's text as the book shows it, its lines as paragraphs", () => {
    expect(cleanEpubQuote("第一段的文字。\n第二段的文字。")).toBe("第一段的文字。\n\n第二段的文字。");
    expect(cleanEpubQuote("第一段\n\n\n第二段\r\n第三段")).toBe("第一段\n\n第二段\n\n第三段");
  });

  it("drops a paragraph's indent and doubled spaces, and keeps the spaces the book has", () => {
    expect(cleanEpubQuote("\u3000\u3000系統一快速直覺，  系統二  緩慢。 ")).toBe("系統一快速直覺， 系統二 緩慢。");
    expect(cleanEpubQuote("康納曼 著\u00a0\u00a0譯者")).toBe("康納曼 著 譯者");
  });

  it("is empty for a selection of nothing but space", () => {
    expect(cleanEpubQuote(" \n\u3000\n ")).toBe("");
  });
});
