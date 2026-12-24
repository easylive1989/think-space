import { describe, expect, it } from "vitest";
import { BOARD_EMBED_QUOTE, boardEmbedOf, boardEmbedQuote, isBoardEmbedId, markdownAsText } from "../src";

describe("an embedded board", () => {
  it("is a quote of one line: the marker and a mention with no name", () => {
    expect(boardEmbedQuote("sp_1")).toBe("> [!BOARD] [[sp_1|]]");
    expect(boardEmbedOf("[!BOARD] [[sp_1|]]")).toBe("sp_1");
    expect(boardEmbedOf("[!board] [[sp_1|]]\n")).toBe("sp_1");
  });

  it("is no embed with a name, more lines, or anything else on its line", () => {
    expect(boardEmbedOf("[!BOARD] [[sp_1|我的白板]]")).toBeNull();
    expect(boardEmbedOf("[!BOARD] [[sp_1|]]\n更多")).toBeNull();
    expect(boardEmbedOf("[!BOARD] [[sp_1|]] 和字")).toBeNull();
    expect(boardEmbedOf("[!BOARD]")).toBeNull();
    expect(boardEmbedOf("[!NOTE] [[sp_1|]]")).toBeNull();
    expect(boardEmbedOf("[!BOARD] [[a b|]]")).toBeNull();
  });

  it("is found as a whole line of an article", () => {
    const md = "開頭\n\n> [!BOARD] [[sp_1|]]\n\n> [!BOARD] [[sp_2|x]]\n";
    expect([...md.matchAll(BOARD_EMBED_QUOTE)].map((m) => m[2])).toEqual(["sp_1"]);
  });

  it("takes ids as mentions do", () => {
    expect(isBoardEmbedId("abc-_1")).toBe(true);
    expect(isBoardEmbedId("a\"b")).toBe(false);
    expect(isBoardEmbedId(1)).toBe(false);
  });

  it("is no words of the article's", () => {
    const text = markdownAsText("前面\n\n> [!BOARD] [[sp_1|]]\n\n後面");
    expect(text).not.toContain("BOARD");
    expect(text).not.toContain("sp_1");
    expect(text.replace(/\s+/g, " ")).toBe("前面 後面");
  });
});
