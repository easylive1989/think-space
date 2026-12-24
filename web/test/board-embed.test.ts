import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import { boardEmbedQuote } from "@think/shared";
import { editorExtensions, renderMarkdown, roundTripMarkdown } from "../src/cards/markdown";
import { putBoardEmbed } from "../src/cards/board-embed-node";

const shown = (html: string) => {
  const box = document.createElement("div");
  box.innerHTML = html;
  return box;
};
const editorWith = (content: string) => new Editor({ extensions: editorExtensions(), content, contentType: "markdown" });

describe("an embedded board, shown", () => {
  it("is a place for the board, its id alone, among the article's other blocks", () => {
    const box = shown(renderMarkdown(`前面\n\n${boardEmbedQuote("sp_1")}\n\n後面`));
    const place = box.querySelectorAll("[data-board-embed]");
    expect(place.length).toBe(1);
    expect(place[0]!.getAttribute("data-board-embed")).toBe("sp_1");
    expect(place[0]!.className).toBe("board-embed");
    expect(place[0]!.textContent).toBe("");
    expect(box.querySelector("blockquote")).toBeNull();
    expect(box.querySelector("a.mention")).toBeNull();
    expect(box.textContent).toContain("前面");
    expect(box.textContent).toContain("後面");
  });

  it("is an ordinary quote when it names the board or says more", () => {
    for (const md of ["> [!BOARD] [[sp_1|我的白板]]", "> [!BOARD] [[sp_1|]]\n> 多一行"]) {
      const box = shown(renderMarkdown(md));
      expect(box.querySelector("[data-board-embed]")).toBeNull();
      expect(box.querySelector("blockquote")).not.toBeNull();
    }
  });
});

describe("an embedded board, edited", () => {
  it("comes back as it was written, around other blocks", () => {
    for (const md of [boardEmbedQuote("sp_1"), `前面\n\n${boardEmbedQuote("sp_1")}\n\n後面`]) {
      expect(roundTripMarkdown(md).trimEnd()).toBe(md);
    }
  });

  it("is one block of its own", () => {
    const editor = editorWith(boardEmbedQuote("sp_1"));
    try {
      expect(editor.state.doc.firstChild!.type.name).toBe("boardEmbed");
      expect(editor.state.doc.firstChild!.attrs.space).toBe("sp_1");
      expect(editor.view.dom.querySelector(".board-embed-edit[data-board-embed='sp_1']")).not.toBeNull();
    } finally {
      editor.destroy();
    }
  });

  it("is put where `[[` was typed, splitting the line, and written as its quote", () => {
    const editor = editorWith("前面[[我的後面");
    try {
      const text = editor.state.doc.textContent;
      const from = 1 + text.indexOf("[[");
      putBoardEmbed(editor, { from, to: from + "[[我的".length }, "sp_1");
      expect(editor.getMarkdown().trim()).toBe(`前面\n\n${boardEmbedQuote("sp_1")}\n\n後面`);
    } finally {
      editor.destroy();
    }
  });

  it("pastes back as a board when copied from the reader", () => {
    const editor = editorWith("");
    try {
      editor.commands.setContent(renderMarkdown(boardEmbedQuote("sp_2")), { contentType: "html" } as never);
      expect(editor.getMarkdown().trim()).toBe(boardEmbedQuote("sp_2"));
    } finally {
      editor.destroy();
    }
  });
});
