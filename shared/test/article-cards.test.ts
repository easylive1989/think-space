import { describe, it, expect } from "vitest";
import { articleCardContent, ARTICLE_CARD_SIZE, articleCardOf, buildArticleCard, canShare, fitsKind } from "../src/elements";
import { WRITABLE_ELEMENT_KINDS } from "../src/model";
import { elementLabel } from "../src/links";
import { articleExcerpt } from "../src/article-excerpt";

const data = (el: { data: unknown }) => el.data as Record<string, any>;

describe("article cards (文章卡)", () => {
  it("are a card the canvas draws itself, pointing at an article by its id only", () => {
    const card = buildArticleCard({ articleId: "a9", x: 10, y: 20, index: "a0" });
    expect(card.kind).toBe("reading");
    expect(card.text).toBe("[[a9|]]");
    expect(data(card)).toMatchObject({
      id: card.id, type: "embeddable", x: 10, y: 20, width: ARTICLE_CARD_SIZE.width, height: ARTICLE_CARD_SIZE.height,
      link: `thinkspace://card/${card.id}`, customData: { kind: "reading", article: "a9" }, index: "a0", frameId: null,
    });
    expect(ARTICLE_CARD_SIZE).toEqual({ width: 260, height: 180 });
    expect(articleCardOf(card.data)).toBe("a9");
    expect(fitsKind("reading", card.data)).toBe(true);
    expect(fitsKind("reading", { type: "rectangle" })).toBe(false);
  });

  it("are written by the canvas, the CLI and the API, and never shared", () => {
    expect(WRITABLE_ELEMENT_KINDS).toContain("reading");
    expect(canShare("reading")).toBe(false);
  });

  it("show a mention of their article with no name: the title is looked up as it is drawn", () => {
    expect(articleCardContent("abc_-1")).toEqual({ text: "[[abc_-1|]]", customData: { kind: "reading", article: "abc_-1" } });
  });

  it("read no article from anything else", () => {
    for (const d of [null, {}, { customData: {} }, { customData: { article: 3 } }, { customData: { article: "bad id!" } }, { customData: { article: "" } }])
      expect(articleCardOf(d)).toBeUndefined();
  });

  it("are named 文章卡 where they are listed (an article's 被提到)", () => {
    expect(elementLabel({ kind: "reading", text: "[[a9|]]" })).toBe("文章卡");
  });
});

describe("articleExcerpt", () => {
  it("is the article's summary when it has one, on one line", () => {
    expect(articleExcerpt({ summary: "  第一行\n第二行 ", body: "# 標題\n\n內文", format: undefined })).toBe("第一行 第二行");
  });

  it("is the start of a markdown article's words, without its marks", () => {
    expect(articleExcerpt({ body: "# 大標\n\n**粗體**與 [[x1|提到的卡]]，{{red|紅字}}。\n\n- 清單", format: undefined }))
      .toBe("大標 粗體與 提到的卡，紅字。 清單");
  });

  it("is the start of an HTML article's words", () => {
    expect(articleExcerpt({ body: "<style>p{color:red}</style><h1>標題</h1><p>一段 &amp; 字</p>", format: "html" })).toBe("標題 一段 & 字");
  });

  it("is at most 120 characters, with … when cut", () => {
    const out = articleExcerpt({ body: "字".repeat(300), format: undefined })!;
    expect(Array.from(out)).toHaveLength(121);
    expect(out.endsWith("…")).toBe(true);
  });

  it("is nothing for an article with no words", () => {
    expect(articleExcerpt({ body: "", format: undefined })).toBeUndefined();
    expect(articleExcerpt({ summary: " ", body: "\n\n", format: undefined })).toBeUndefined();
  });
});
