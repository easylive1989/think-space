import { describe, it, expect, afterEach } from "vitest";
import { Editor } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import type { ElementSummary } from "@think/shared";
import { editorExtensions } from "../src/cards/markdown";
import { HighlightQuotes } from "../src/cards/highlight-quote-editor";
import { createMentionResolver } from "../src/cards/mention-resolver";

const summary: ElementSummary = {
  status: "ok", id: "h1", kind: "highlight", label: "深入理解 AI Agent p.42", color: "pink", quote: "上下文…",
  text: "上下文決定上限。", doc: { kind: "book", id: "b1", format: "pdf", at: true }, placements: [],
};

let editor: Editor | null = null;
afterEach(() => { editor?.destroy(); editor = null; });

async function open(md: string, onOpen: (id: string) => void = () => {}) {
  const resolver = createMentionResolver({ lookup: async (ids) => ids.flatMap((id) => (id === "h1" ? [summary] : [])), setTimer: (fn) => setTimeout(fn, 0) });
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [...editorExtensions(), HighlightQuotes.configure({ resolver, onOpen })],
    content: md, contentType: "markdown",
  });
  resolver.get("h1");
  await new Promise((r) => setTimeout(r, 10));
  return editor;
}
const quotes = (e: Editor) => [...e.view.dom.querySelectorAll(".highlight-quote")];

describe("HighlightQuotes (the editor's 畫線引用)", () => {
  it("draws a highlight alone in its paragraph as a quote, the stored markdown unchanged", async () => {
    const e = await open("前面\n\n[[h1|舊]]\n\n中間有 [[h1|舊]] 的句子");
    expect(quotes(e)).toHaveLength(1);
    expect([...quotes(e)[0]!.classList]).toEqual(expect.arrayContaining(["highlight-quote", "hq-in-editor", "hl-pink"]));
    expect(quotes(e)[0]!.querySelector(".hq-text")!.textContent).toBe("上下文決定上限。");
    expect(quotes(e)[0]!.querySelector(".hq-source")!.textContent).toBe("深入理解 AI Agent p.42");
    expect(e.view.dom.querySelector(".hq-paragraph a.mention")).not.toBeNull();
    expect(e.getMarkdown()).toBe("前面\n\n[[h1|舊]]\n\n中間有 [[h1|舊]] 的句子");
  });

  it("keeps the quote drawn when pressed or when the caret lands in its paragraph: it is taken whole instead", async () => {
    const e = await open("前面\n\n[[h1|舊]]\n\n後面");
    quotes(e)[0]!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(quotes(e)).toHaveLength(1);
    expect(e.state.selection).toBeInstanceOf(NodeSelection);
    expect((e.state.selection as NodeSelection).node.firstChild!.type.name).toBe("mentionLink");
    e.commands.setTextSelection(1);
    expect(e.state.selection).toBeInstanceOf(TextSelection);
    // a caret put in its paragraph (a click beside it, undo) takes it whole
    e.commands.setTextSelection(5);
    expect(e.state.selection).toBeInstanceOf(NodeSelection);
    expect(quotes(e)).toHaveLength(1);
  });

  it("removes the quote with its 刪除, and leaves the rest", async () => {
    const e = await open("前面\n\n[[h1|舊]]\n\n後面");
    const remove = [...quotes(e)[0]!.querySelectorAll<HTMLButtonElement>(".hq-tools button")].at(-1)!;
    remove.click();
    expect(e.getMarkdown()).toBe("前面\n\n後面");
  });

  it("opens where it is from with its 打開原文", async () => {
    const opened: string[] = [];
    const e = await open("[[h1|舊]]", (id) => opened.push(id));
    quotes(e)[0]!.querySelector<HTMLButtonElement>(".hq-tools button")!.click();
    expect(opened).toEqual(["h1"]);
  });

  it("draws one followed by spaces too, as the [[ picker leaves it (`[[h1|舊]] `), as the reader does", async () => {
    const e = await open("前面\n\n[[h1|舊]] \n\n後面");
    expect(quotes(e)).toHaveLength(1);
    e.commands.setTextSelection(5);
    expect(e.state.selection).toBeInstanceOf(NodeSelection);
  });

  it("leaves one with words beside it a link", async () => {
    const e = await open("[[h1|舊]] 的句子");
    expect(quotes(e)).toHaveLength(0);
  });

  it("leaves a mention of anything else a link", async () => {
    const e = await open("[[a1|文章]]");
    expect(quotes(e)).toHaveLength(0);
  });
});
