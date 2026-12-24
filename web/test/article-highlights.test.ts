import { describe, it, expect, vi, afterEach } from "vitest";
import type { ArticleLocator } from "@think/shared";
import { renderMarkdown } from "../src/cards/markdown";
import { anchorQuote, articleLocator, articleText, withoutSpaces } from "../src/highlights/article-anchor";
import { createPainter, FOCUS_LAYER, rangeAt } from "../src/highlights/paint";

const page = (html: string) => {
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.append(root);
  return root;
};
/** a range over `words`, the n-th time they are in the page's text node */
function rangeOf(root: HTMLElement, words: string, n = 0): Range {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let seen = 0;
  for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
    for (let i = t.data.indexOf(words); i >= 0; i = t.data.indexOf(words, i + 1)) {
      if (seen++ < n) continue;
      const r = document.createRange();
      r.setStart(t, i);
      r.setEnd(t, i + words.length);
      return r;
    }
  }
  throw new Error(`no ${words}`);
}

afterEach(() => { document.body.innerHTML = ""; });
const none = () => ({ label: "", className: "" });

describe("an article's text, for its highlights", () => {
  it("is what the page reads without spaces, and gives back the page's range of any part of it", () => {
    const root = page(renderMarkdown("# 標題\n\n系統一 **很快**，系統二\n很慢。\n\n- 第一點", none));
    const t = articleText(root);
    expect(t.text).toBe("標題系統一很快，系統二很慢。第一點");
    const start = t.text.indexOf("很快");
    expect(t.range(start, start + 7).toString()).toBe("很快，系統二\n很");
  });

  it("makes a locator of selected words: where they start, and the text before and after", () => {
    const root = page(renderMarkdown(`${"前".repeat(40)}\n\n系統一 很快，系統二很慢。${"後".repeat(40)}`, none));
    const loc = articleLocator(root, rangeOf(root, "很快，系統二"), "很快，系統二")!;
    expect(loc).toEqual({ kind: "article", start: 43, prefix: `${"前".repeat(29)}系統一`, suffix: `很慢。${"後".repeat(29)}` });
    // a quote cut short: its context is after what is kept
    expect(articleLocator(root, rangeOf(root, "很快，系統二"), "很快")!.suffix.startsWith("，系統二很慢")).toBe(true);
    expect(articleLocator(root, rangeOf(root, "很快"), "  ")).toBeNull();
    expect(articleLocator(page("<p>別處</p>"), rangeOf(root, "很快"), "很快")).toBeNull();
  });
});

describe("an article with a board embedded in it", () => {
  it("counts none of the board's card as the article's words", () => {
    const root = page(renderMarkdown("開頭\n\n> [!BOARD] [[sp_1|]]\n\n系統一很快", none));
    const before = articleLocator(root, rangeOf(root, "很快"), "很快")!;
    // the card drawn into its place (reader/BoardEmbed.tsx) changes nothing
    root.querySelector(".board-embed")!.innerHTML = "<figure><span>白板</span><span>我的白板 展開 打開白板</span></figure>";
    expect(articleText(root).text).toBe("開頭系統一很快");
    expect(articleLocator(root, rangeOf(root, "很快"), "很快")).toEqual(before);
    expect(before.start).toBe(5);
  });
});

describe("finding a highlight again", () => {
  const at = (start: number, prefix: string, suffix: string): ArticleLocator => ({ kind: "article", start, prefix, suffix });

  it("takes the place whose text around it is most like the highlight's, of words the article has more than once", () => {
    const text = "甲說系統一很快乙說系統一很慢丙說系統一很快";
    expect(anchorQuote(text, "系統一", at(0, "乙說", "很慢"))).toEqual({ start: 9, end: 12 });
    expect(anchorQuote(text, "系統 一", at(0, "丙說", "很快"))).toEqual({ start: 16, end: 19 });
    // as like as each other: the one nearest where it was
    expect(anchorQuote(text, "系統一", at(15, "", ""))).toEqual({ start: 16, end: 19 });
    expect(anchorQuote(text, "系統一", at(1, "", ""))).toEqual({ start: 2, end: 5 });
  });

  it("finds it after the article is edited elsewhere, and not when its words were changed", () => {
    const before = "開頭。系統一很快，系統二很慢。結尾。";
    const loc = at(before.indexOf("系統二"), "系統一很快，", "很慢。結尾。");
    const after = `新加的一段話。${before}`;
    expect(anchorQuote(after, "系統二", loc)).toEqual({ start: after.indexOf("系統二"), end: after.indexOf("系統二") + 3 });
    expect(anchorQuote("開頭。系統一很快，系統2很慢。", "系統二", loc)).toBeNull();
    expect(anchorQuote(before, " \n", loc)).toBeNull();
  });

  it("finds random selections of random articles where they were, and after text is added before them", () => {
    const words = ["系統", "一", "快", "慢", "思考", "的", "是", "我們", "**粗體**", "`碼`", "[連結](https://x.y)", "\n\n", "\n- ", " "];
    let seed = 7;
    const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
    for (let round = 0; round < 60; round++) {
      const md = Array.from({ length: 80 + rand(120) }, () => words[rand(words.length)]).join("");
      const root = page(renderMarkdown(md, none));
      const t = articleText(root);
      if (t.text.length < 10) continue;
      const start = rand(t.text.length - 5);
      const end = start + 1 + rand(Math.min(30, t.text.length - start - 1));
      const range = t.range(start, end);
      const quote = range.toString().trim();
      const loc = articleLocator(root, range, quote)!;
      expect(loc.start, md).toBe(start);
      expect(anchorQuote(t.text, quote, loc), md).toEqual({ start, end });
      const added = `加在前面的${round}段`;
      expect(anchorQuote(added + t.text, quote, loc), md).toEqual({ start: start + added.length, end: end + added.length });
      expect(withoutSpaces(t.range(start, end).toString())).toBe(t.text.slice(start, end));
      root.remove();
    }
  });
});

describe("the painter", () => {
  class FakeHighlight extends Set<Range> { constructor(...r: Range[]) { super(r); } }
  const install = () => {
    const highlights = new Map<string, Set<Range>>();
    vi.stubGlobal("CSS", { highlights });
    vi.stubGlobal("Highlight", FakeHighlight);
    return highlights;
  };
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it("draws each highlight in its colour's layer, moves it to another, and takes away all it drew", () => {
    const layers = install();
    const p = createPainter();
    const [a, b] = [document.createRange(), document.createRange()];
    p.set("h1", "yellow", [a]);
    p.set("h2", "pink", [b]);
    expect([...layers.get("think-hl-yellow")!]).toEqual([a]);
    p.set("h1", "blue", [a]);
    expect(layers.get("think-hl-yellow")!.size).toBe(0);
    expect([...layers.get("think-hl-blue")!]).toEqual([a]);
    p.remove("h2");
    expect(layers.get("think-hl-pink")!.size).toBe(0);
    p.clear();
    expect(layers.get("think-hl-blue")!.size).toBe(0);
  });

  it("blinks one to show which it is, then leaves nothing in the focus layer", () => {
    const layers = install();
    vi.useFakeTimers();
    const p = createPainter();
    const r = document.createRange();
    p.flash([r]);
    vi.advanceTimersByTime(0);
    expect(layers.get(FOCUS_LAYER)!.has(r)).toBe(true);
    vi.advanceTimersByTime(500);
    expect(layers.get(FOCUS_LAYER)!.has(r)).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(layers.get(FOCUS_LAYER)!.size).toBe(0);
  });

  it("draws nothing, and breaks nothing, where the browser cannot", () => {
    const p = createPainter();
    p.set("h1", "yellow", [document.createRange()]);
    p.flash([document.createRange()]);
    p.clear();
  });

  it("finds the highlight under a point: the one made last where they overlap", () => {
    const box = (left: number, top: number, w: number, h: number) => ({ left, top, right: left + w, bottom: top + h }) as DOMRect;
    const range = (...rects: DOMRect[]) => ({ getClientRects: () => rects }) as unknown as Range;
    const drawn = new Map<string, Range[]>([["h1", [range(box(0, 0, 100, 20), box(0, 20, 40, 20))]], ["h2", [range(box(30, 20, 50, 20))]]]);
    expect(rangeAt(drawn, 10, 30)?.id).toBe("h1");
    expect(rangeAt(drawn, 35, 30)?.id).toBe("h2");
    expect(rangeAt(drawn, 90, 30)).toBeUndefined();
  });
});
