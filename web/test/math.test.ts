import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import { editorExtensions, renderMarkdown, roundTripMarkdown } from "../src/cards/markdown";
import { renderMath } from "../src/cards/math-render";
import { articleText } from "../src/highlights/article-anchor";
import { previewHtml } from "../src/reader/ai/ai-text";

const page = (md: string, drawn = true) => {
  const div = document.createElement("div");
  div.innerHTML = renderMarkdown(md, undefined, undefined, drawn ? renderMath : undefined);
  return div;
};

describe("formulas on an article's page (文章裡的數學公式)", () => {
  it("draws an inline formula as MathML: a square root", () => {
    const div = page("根號 $\\sqrt{a}$ 很小");
    const math = div.querySelector("span.math[data-math='inline']");
    expect(math).not.toBeNull();
    expect(math!.querySelector("math msqrt mi")?.textContent).toBe("a");
    expect(div.textContent).toContain("根號");
  });

  it("draws a block formula as a display formula", () => {
    const div = page("前\n\n$$\n\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}\n$$\n\n後");
    const block = div.querySelector("div.math-block[data-math='block']");
    expect(block?.querySelector("math")?.getAttribute("display")).toBe("block");
    expect(block?.querySelector("mfrac")).not.toBeNull();
    expect(div.querySelectorAll("p")).toHaveLength(2);
  });

  it("shows a formula that cannot be read as its source in red, the rest of the article as it was", () => {
    const div = page("壞的 $\\sqrt{a$ 公式，**粗體**照常");
    const bad = div.querySelector(".math .math-error");
    expect(bad?.textContent).toBe("$\\sqrt{a$");
    expect(bad?.getAttribute("title")).toBeTruthy();
    expect(div.querySelector("strong")?.textContent).toBe("粗體");
  });

  it("shows the source until what draws formulas has come", () => {
    const div = page("$\\sqrt{a}$", false);
    expect(div.querySelector("span.math")?.textContent).toBe("$\\sqrt{a}$");
    expect(div.querySelector("math")).toBeNull();
  });

  it("leaves money, escaped dollars and code alone", () => {
    const div = page("$100 和 $200\n\n跳脫的 \\$x$\n\n`$y$`\n\n```\n$z$\n```");
    expect(div.querySelector(".math")).toBeNull();
    expect(div.textContent).toContain("$100 和 $200");
    expect(div.querySelector("code")?.textContent).toBe("$y$");
  });

  it("draws nothing a formula's LaTeX could sneak in (links, styles, html)", () => {
    const div = page("$\\href{javascript:alert(1)}{x}$ $\\style{color:red}{y}$ $\\htmlClass{x}{y}$ $<img src=x onerror=1>$");
    expect(div.querySelectorAll(".math")).toHaveLength(4);
    expect(div.querySelector("a, img, [href], [style], [onerror], .x")).toBeNull();
    expect(div.querySelectorAll(".math-error")).toHaveLength(3);
  });

  it("is not counted as the article's words by highlights", () => {
    const div = page("前 $\\sqrt{a}$ 後");
    expect(articleText(div).text).toBe("前後");
    const before = page("前 $\\sqrt{a}$ 後", false);
    expect(articleText(before).text).toBe("前後");
  });
});

describe("formulas in the article editor", () => {
  it("keeps formulas as they were written when an article is edited", () => {
    const md = "根號 $\\sqrt{a}$ 很小\n\n$$\\frac{1}{2}$$\n\n$$\na+b\n= c\n$$";
    expect(roundTripMarkdown(md)).toBe(md);
  });

  it("reads formulas as their own nodes", () => {
    const editor = new Editor({ extensions: editorExtensions(), content: "x $\\sqrt{a}$\n\n$$y$$", contentType: "markdown" });
    try {
      const types: string[] = [];
      editor.state.doc.descendants((n) => { types.push(n.type.name); });
      expect(types).toContain("mathInline");
      expect(types).toContain("mathBlock");
    } finally {
      editor.destroy();
    }
  });

  it("puts a formula in, and changes one", () => {
    const editor = new Editor({ extensions: editorExtensions(), content: "前", contentType: "markdown" });
    try {
      editor.commands.focus("end");
      editor.commands.setMath({ tex: "\\sqrt{a}", display: false });
      expect(editor.getMarkdown()).toBe("前$\\sqrt{a}$");
      let pos = -1;
      editor.state.doc.descendants((n, p) => { if (n.type.name === "mathInline") pos = p; });
      editor.commands.setNodeSelection(pos);
      editor.commands.setMath({ tex: "\\sqrt{b}", display: true });
      expect(editor.getMarkdown().trim()).toBe("前\n\n$$\\sqrt{b}$$");
    } finally {
      editor.destroy();
    }
  });

  it("turns $…$ typed into a formula", () => {
    const editor = new Editor({ extensions: editorExtensions(), content: "", contentType: "markdown" });
    try {
      editor.commands.focus();
      editor.commands.insertContent("根號 $\\sqrt{a}");
      // the closing $ typed, as a key would
      const { from } = editor.state.selection;
      const handled = editor.view.someProp("handleTextInput", (f) => f(editor.view, from, from, "$", () => editor.state.tr.insertText("$", from, from)));
      expect(handled).toBe(true);
      expect(editor.getMarkdown()).toBe("根號 $\\sqrt{a}$");
      let found = false;
      editor.state.doc.descendants((n) => { if (n.type.name === "mathInline") found = true; });
      expect(found).toBe(true);
    } finally {
      editor.destroy();
    }
  });
});

describe("formulas pasted into the article editor", () => {
  // jsdom has no ClipboardEvent, which ProseMirror's pasteText makes
  (globalThis as { ClipboardEvent?: unknown }).ClipboardEvent ??= class extends Event {
    clipboardData: DataTransfer | null;
    constructor(type: string, init?: ClipboardEventInit) { super(type, init); this.clipboardData = init?.clipboardData ?? null; }
  };
  const pasted = (text: string) => {
    const editor = new Editor({ extensions: editorExtensions(), content: "前", contentType: "markdown" });
    try {
      editor.commands.focus("end");
      editor.view.pasteText(text);
      let formulas = 0;
      editor.state.doc.descendants((n) => { if (n.type.name === "mathInline") formulas++; });
      return { md: editor.getMarkdown(), formulas };
    } finally {
      editor.destroy();
    }
  };

  it("turns $…$ and $$…$$ pasted in a line into formulas", () => {
    expect(pasted(" $SE = \\frac{s}{\\sqrt{n}}$ 和 $$\\sqrt{\\frac{p(1-p)}{n}}$$ 後")).toEqual({
      md: "前 $SE = \\frac{s}{\\sqrt{n}}$ 和 $\\sqrt{\\frac{p(1-p)}{n}}$ 後",
      formulas: 2,
    });
  });

  it("leaves money pasted as it is", () => {
    expect(pasted(" $100 和 $200").formulas).toBe(0);
  });
});

describe("formulas in an AI answer (AI 生成、問 AI 的回答)", () => {
  it("draws the answer's formulas as an article does, and the preview keeps them", () => {
    const answer = "- 雙尾檢定：|t| > $t_{\\alpha/2,\\,df}$ 就顯著\n- P 值：$P = 2 \\times P(T > |t|)$\n\n$$\n\\sqrt{a}\n$$";
    const div = document.createElement("div");
    div.innerHTML = previewHtml(renderMarkdown(answer, undefined, undefined, renderMath));
    expect(div.querySelectorAll("span.math[data-math='inline'] math")).toHaveLength(2);
    expect(div.querySelector("span.math msub")).not.toBeNull();
    expect(div.querySelector("div.math-block math msqrt")).not.toBeNull();
    expect(div.textContent).not.toContain("$");
  });
});
