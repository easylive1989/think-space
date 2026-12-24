import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import { editorExtensions, renderMarkdown, roundTripMarkdown } from "../src/cards/markdown";

const quoteOf = (html: string) => {
  const box = document.createElement("div");
  box.innerHTML = html;
  return box.querySelector("blockquote")!;
};

describe("colored quotes, shown", () => {
  it("draws a marked quote in its color, without the marker", () => {
    const q = quoteOf(renderMarkdown("> [!CAUTION]\n> 小心這裡"));
    expect(q.className).toBe("quote-red");
    expect(q.dataset.quote).toBe("red");
    expect(q.textContent!.trim()).toBe("小心這裡");
  });

  it("keeps the rest of the quote as markdown", () => {
    const q = quoteOf(renderMarkdown("> [!note]\n> **重點**\n>\n> - 一\n> - 二"));
    expect(q.dataset.quote).toBe("blue");
    expect(q.querySelector("strong")!.textContent).toBe("重點");
    expect(q.querySelectorAll("li")).toHaveLength(2);
    expect(q.textContent).not.toContain("[!");
  });

  it("leaves a plain quote, and a marker that is not alone on the first line, as they were", () => {
    expect(quoteOf(renderMarkdown("> 一般的引言")).getAttribute("data-quote")).toBeNull();
    expect(quoteOf(renderMarkdown("> [!NOTE] 同一行")).textContent).toContain("[!NOTE] 同一行");
    expect(quoteOf(renderMarkdown("> 第一行\n> [!NOTE]")).getAttribute("data-quote")).toBeNull();
  });

  it("colors a nested quote by its own marker", () => {
    const box = document.createElement("div");
    box.innerHTML = renderMarkdown("> [!TIP]\n> 外面\n>\n> > [!WARNING]\n> > 裡面");
    expect([...box.querySelectorAll("blockquote")].map((q) => q.dataset.quote)).toEqual(["green", "yellow"]);
  });
});

describe("colored quotes, edited", () => {
  it("survive an edit without changes", () => {
    for (const md of [
      "> [!NOTE]\n> 藍色",
      "> [!TIP]\n> 綠色",
      "> [!IMPORTANT]\n> 紫色",
      "> [!WARNING]\n> 黃色",
      "> [!CAUTION]\n> 紅色",
      "> [!CAUTION]\n> 第一段\n>\n> 第二段",
      "> 一般的引言",
      "前面\n\n> [!NOTE]\n> 中間\n\n後面",
    ]) expect(roundTripMarkdown(md)).toBe(md);
  });

  it("reads a marker on a line of its own, before a list or a blank line", () => {
    expect(roundTripMarkdown("> [!NOTE]\n> - 一\n> - 二")).toBe("> [!NOTE]\n> - 一\n> - 二");
    expect(roundTripMarkdown("> [!NOTE]\n>\n> 文字")).toBe("> [!NOTE]\n> 文字");
    expect(quoteOf(renderMarkdown("> [!NOTE]\n> - 一")).dataset.quote).toBe("blue");
  });

  it("keeps a marker with nothing after it as words", () => {
    // (the editor escapes brackets in words, so it stays words)
    expect(roundTripMarkdown("> [!NOTE]")).toBe("> \\[!NOTE\\]");
    expect(quoteOf(renderMarkdown("> [!NOTE]")).getAttribute("data-quote")).toBeNull();
  });

  it("writes the marker in capitals", () => {
    expect(roundTripMarkdown("> [!caution]\n> 紅")).toBe("> [!CAUTION]\n> 紅");
  });

  it("set and unset by the quote's color", () => {
    const editor = new Editor({ extensions: editorExtensions(), content: "> 一段話", contentType: "markdown" });
    try {
      editor.commands.setTextSelection(3);
      editor.commands.setQuoteColor("purple");
      // (the editor adds an empty line after a quote at the end, to type in)
      expect(editor.getMarkdown().trimEnd()).toBe("> [!IMPORTANT]\n> 一段話");
      expect(editor.getAttributes("blockquote").color).toBe("purple");
      editor.commands.setQuoteColor(null);
      expect(editor.getMarkdown().trimEnd()).toBe("> 一段話");
    } finally {
      editor.destroy();
    }
  });

  it("reads the color back from copied HTML", () => {
    const editor = new Editor({ extensions: editorExtensions(), content: '<blockquote data-quote="green"><p>貼上的</p></blockquote>' });
    try {
      expect(editor.getMarkdown()).toBe("> [!TIP]\n> 貼上的");
    } finally {
      editor.destroy();
    }
  });
});
