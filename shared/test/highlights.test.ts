import { describe, it, expect } from "vitest";
import {
  buildHighlightCard, CARD_LINK_PREFIX, highlightColor, highlightLabel, highlightTarget, MENTION_RE, QUOTE_MAX, quoteCardContent, quoteMarkdown,
  type HighlightSummary,
} from "../src";

const data = (el: { data: unknown }) => el.data as Record<string, any>;
const at = (x: number, y: number, width: number, height: number, index: string, extra: Record<string, unknown> = {}) =>
  ({ data: { x, y, width, height, index, ...extra } });

describe("highlight colours", () => {
  it("reads a stored colour, and anything else as yellow", () => {
    expect(highlightColor("pink")).toBe("pink");
    expect(highlightColor("green")).toBe("green");
    expect(highlightColor(undefined)).toBe("yellow");
    expect(highlightColor("red")).toBe("yellow");
  });
});

describe("highlightLabel", () => {
  const h = { quote: "系統一運作快速、自動，幾乎不費力，也沒有自主控制的感覺。", where: "", source: undefined, doc: undefined };

  it("names a book's highlight by the book and where in it", () => {
    const book = { ...h, doc: { kind: "book" as const, id: "b1" }, where: "p.12" };
    expect(highlightLabel(book, { title: "快思慢想" })).toBe("快思慢想 p.12");
    expect(highlightLabel({ ...book, where: "第三章" }, { title: "快思慢想" })).toBe("快思慢想 · 第三章");
    expect(highlightLabel({ ...book, where: "" }, { title: "快思慢想" })).toBe("快思慢想");
  });

  it("names an article's highlight by its title, and where when it was typed in", () => {
    const article = { ...h, doc: { kind: "article" as const, id: "a1" } };
    expect(highlightLabel(article, { title: "深度工作" })).toBe("深度工作");
    expect(highlightLabel({ ...article, where: "第二段" }, { title: "深度工作" })).toBe("深度工作 · 第二段");
  });

  it("says a deleted book or article is gone", () => {
    const book = { ...h, doc: { kind: "book" as const, id: "b1" }, where: "p.12" };
    expect(highlightLabel(book, { title: "快思慢想", deleted: true })).toBe("已刪除");
    expect(highlightLabel(book, undefined)).toBe("已刪除");
  });

  it("takes a source typed by hand as it is, on one line", () => {
    expect(highlightLabel({ ...h, source: "原子習慣\np.32" })).toBe("原子習慣 p.32");
  });

  it("names a highlight with no source by the start of its quote", () => {
    expect(highlightLabel(h)).toBe("系統一運作快速、自動，幾乎不費力，也沒有自主控制…");
    expect(highlightLabel({ ...h, quote: "短\n句" })).toBe("短 句");
  });
});

describe("quoteCardContent", () => {
  it("quotes a book's highlight with a mention of the highlight itself", () => {
    const content = quoteCardContent(
      { id: "h1", quote: "  系統一很快  ", color: "yellow", doc: { kind: "book", id: "b1" } }, "快思慢想 p.12");
    expect(content.text).toBe("系統一很快\n\n— [[h1|快思慢想 p.12]]");
    expect(content.customData).toEqual({ kind: "quote", sourced: true });
  });

  it("keeps a typed source as text, and has no source line without one", () => {
    expect(quoteCardContent({ id: "h1", quote: "q", color: "pink", source: "原子習慣 p.32" }, "原子習慣 p.32"))
      .toEqual({ text: "q\n\n— 原子習慣 p.32", customData: { kind: "quote", color: "pink", sourced: true } });
    expect(quoteCardContent({ id: "h1", quote: "q", color: "blue", source: "   " }, "q"))
      .toEqual({ text: "q", customData: { kind: "quote", color: "blue" } });
    expect(quoteCardContent({ id: "h1", quote: "q", color: "green" }, "q"))
      .toEqual({ text: "q", customData: { kind: "quote", color: "green" } });
  });

  it("keeps the quote and a typed source from being read as markup, and the label from ending the mention", () => {
    const doc = quoteCardContent(
      { id: "h1", quote: "見 [[x|y]] 與 {{red|z}}", color: "yellow", doc: { kind: "article", id: "a1" } }, "a]]b|c}}\nd");
    expect([...doc.text.matchAll(MENTION_RE)].map((m) => m[1])).toEqual(["h1"]);
    expect(doc.text).not.toContain("{{");
    expect(doc.text.endsWith("[[h1|a］］b｜c｝｝ d]]")).toBe(true);
    const typed = quoteCardContent({ id: "h1", quote: "q", color: "yellow", source: "[[x|偽造]] {{red|紅}}" }, "");
    expect([...typed.text.matchAll(MENTION_RE)]).toHaveLength(0);
    expect(typed.text).not.toContain("{{");
  });
});

describe("quoteMarkdown", () => {
  it("is the card's words as a markdown blockquote, every line of it", () => {
    expect(quoteMarkdown({ id: "h1", quote: "系統一很快\n\n系統二很慢", color: "blue", doc: { kind: "article", id: "a1" } }, "雙系統理論"))
      .toBe("> 系統一很快\n>\n> 系統二很慢\n>\n> — [[h1|雙系統理論]]");
    expect(quoteMarkdown({ id: "h1", quote: "q", color: "yellow" }, "q")).toBe("> q");
  });
});

describe("buildHighlightCard", () => {
  const h = { id: "h1", quote: "系統一很快", color: "green" as const, doc: { kind: "book" as const, id: "b1" } };

  it("is a quote card to the right of what the space holds, drawn above it", () => {
    const card = buildHighlightCard(h, "快思慢想 p.12",
      { existing: [at(0, 50, 100, 100, "a0"), at(300, -20, 200, 80, "a2"), at(2000, 0, 10, 10, "a9", { isDeleted: true })] });
    expect(card.kind).toBe("quote");
    expect(card.text).toBe("系統一很快\n\n— [[h1|快思慢想 p.12]]");
    expect(data(card)).toMatchObject({
      id: card.id, type: "embeddable", x: 580, y: -20, width: 280, link: `${CARD_LINK_PREFIX}${card.id}`,
      customData: { kind: "quote", color: "green", sourced: true }, backgroundColor: "transparent", isDeleted: false,
    });
    expect(data(card).index > "a2").toBe(true);
  });

  it("is drawn above an index given for the deleted elements the space had", () => {
    expect(data(buildHighlightCard(h, "t", { existing: [at(0, 0, 10, 10, "a2")], after: "a7" })).index > "a7").toBe(true);
    expect(data(buildHighlightCard(h, "t", { existing: [at(0, 0, 10, 10, "a2")], after: "a1" })).index > "a2").toBe(true);
  });

  it("is centred on a point when given one", () => {
    const card = buildHighlightCard(h, "t", { existing: [at(0, 0, 10, 10, "a0")], center: { x: 1000, y: 500 } });
    expect(data(card).x).toBe(1000 - 140);
    expect(data(card).y).toBe(Math.round(500 - data(card).height / 2));
  });

  it("grows with a long quote, up to a limit", () => {
    const short = buildHighlightCard({ ...h, quote: "短" }, "t", { existing: [] });
    const long = buildHighlightCard({ ...h, quote: "長".repeat(400) }, "t", { existing: [] });
    const huge = buildHighlightCard({ ...h, quote: "長".repeat(QUOTE_MAX) }, "t", { existing: [] });
    expect(data(short)).toMatchObject({ x: 0, y: 0 });
    expect(data(long).height).toBeGreaterThan(data(short).height);
    expect(data(huge).height).toBe(640);
  });

  it("is as tall as a short quote and its source need, not a sticky note's square", () => {
    const card = buildHighlightCard({ ...h, quote: "專注是一種能力", doc: { kind: "article", id: "a".repeat(22) } }, "深度工作", { existing: [] });
    // quote, blank line, source, and room around them
    expect(data(card).height).toBeLessThan(140);
    expect(data(card).height).toBeGreaterThanOrEqual(24 + 4 * 22);
  });
});

describe("highlightTarget", () => {
  const s = (extra: Partial<HighlightSummary>): HighlightSummary =>
    ({ status: "ok", id: "h1", kind: "highlight", label: "l", color: "yellow", quote: "q", placements: [], ...extra });
  const placements = [{ id: "e1", spaceId: "s1", spaceName: "一" }, { id: "e2", spaceId: "s2", spaceName: "二" }];

  it("opens a book or article at the highlight when it has a place there", () => {
    expect(highlightTarget(s({ doc: { kind: "book", id: "b1", format: "pdf", at: true }, placements }))).toEqual({ bookId: "b1", at: "h1" });
    expect(highlightTarget(s({ doc: { kind: "article", id: "a1", at: true } }))).toEqual({ articleId: "a1", at: "h1" });
  });

  it("opens a typed-in highlight's book or article, where it was left", () => {
    expect(highlightTarget(s({ doc: { kind: "book", id: "b1", format: "epub", at: false } }))).toEqual({ bookId: "b1" });
    expect(highlightTarget(s({ doc: { kind: "article", id: "a1", at: false } }))).toEqual({ articleId: "a1" });
  });

  it("opens its card otherwise: the one in this space, else the first", () => {
    expect(highlightTarget(s({ placements }), "s2")).toEqual({ spaceId: "s2", elementId: "e2" });
    expect(highlightTarget(s({ placements }), "s9")).toEqual({ spaceId: "s1", elementId: "e1" });
    expect(highlightTarget(s({}))).toBeUndefined();
  });
});
