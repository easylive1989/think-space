import { describe, it, expect } from "vitest";
import type { ElementSummary, HighlightSummary } from "@think/shared";
import { renderMarkdown } from "../src/cards/markdown";
import { summaryView } from "../src/cards/mention-view";
import { highlightQuotes } from "../src/cards/highlight-quote";

const hl = (over: Partial<HighlightSummary> = {}): HighlightSummary => ({
  status: "ok", id: "h1", kind: "highlight", label: "深入理解 AI Agent p.42", color: "green", quote: "上下文決定…",
  text: "上下文決定 Agent 的上限。\n模型看得到什麼，就能做什麼。", doc: { kind: "book", id: "b1", format: "pdf", at: true }, placements: [], ...over,
});
const page = (md: string, ...summaries: ElementSummary[]) => {
  const map = new Map(summaries.map((s) => [s.id, s]));
  const box = document.createElement("div");
  box.innerHTML = highlightQuotes(renderMarkdown(md, summaryView(map, "")), map);
  return box;
};

describe("highlightQuotes (文章裡的畫線引用)", () => {
  it("draws a highlight alone in its paragraph as a quote: its whole text, its color, its source, opened as its mention", () => {
    const box = page("前面\n\n[[h1|舊的名字]]\n\n後面", hl());
    const quote = box.querySelector("a.highlight-quote")!;
    expect(quote.className).toBe("mention highlight-quote hl-green");
    expect(quote.getAttribute("data-mention")).toBe("h1");
    expect(quote.querySelector(".hq-text")!.innerHTML).toBe("<span>上下文決定 Agent 的上限。<br>模型看得到什麼，就能做什麼。</span>");
    expect(quote.querySelector(".hq-source")!.textContent).toBe("深入理解 AI Agent p.42");
    expect([...box.children].map((e) => e.tagName)).toEqual(["P", "A", "P"]);
  });

  it("leaves a highlight mentioned in a sentence, and anything else alone, a link", () => {
    const box = page("見 [[h1|那段]] 這裡\n\n[[a1|文章]]", hl(), { status: "ok", id: "a1", kind: "article", label: "文章" } as ElementSummary);
    expect(box.querySelector(".highlight-quote")).toBeNull();
    expect(box.querySelectorAll("a.mention")).toHaveLength(2);
  });

  it("keeps a highlight a link until its whole quote is known", () => {
    expect(page("[[h1|舊]]").querySelector(".highlight-quote")).toBeNull();
    expect(page("[[h1|舊]]", hl({ text: undefined })).querySelector(".highlight-quote")).toBeNull();
  });

  it("shows a highlight whose book is gone with its quote, its source 已刪除, opening nothing", () => {
    const box = page("[[h1|舊]]", hl({ label: "已刪除", doc: undefined }));
    const quote = box.querySelector(".highlight-quote")!;
    expect(quote.tagName).toBe("DIV");
    expect(quote.classList.contains("hq-deleted")).toBe(true);
    expect(quote.hasAttribute("data-mention")).toBe(false);
    expect(quote.querySelector(".hq-source")!.textContent).toBe("已刪除");
  });

  it("escapes the quote and its source", () => {
    const box = page("[[h1|x]]", hl({ text: "<img src=x onerror=alert(1)>", label: "<b>書</b>" }));
    expect(box.querySelector("img, b")).toBeNull();
    expect(box.querySelector(".hq-text")!.textContent).toBe("<img src=x onerror=alert(1)>");
  });
});
