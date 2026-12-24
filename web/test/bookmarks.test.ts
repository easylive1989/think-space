import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import { bookmarkQuote, type Bookmark } from "@think/shared";
import { editorExtensions, renderMarkdown, roundTripMarkdown } from "../src/cards/markdown";
import { bookmarkToLink, putBookmark, setBookmarkPreview } from "../src/reader/bookmarks";

const WIKI = "https://zh.wikipedia.org/zh-tw/%E5%B8%95%E6%96%AF%E5%8D%A1";
const full: Bookmark = { url: WIKI, title: "帕斯卡的賭注 - 維基百科", description: "論證認為，理性的個人應該相信上帝存在。", image: "abc_123" };

const shown = (html: string) => {
  const box = document.createElement("div");
  box.innerHTML = html;
  return box;
};
const editorWith = (content: string) => new Editor({ extensions: editorExtensions(), content, contentType: "markdown" });

describe("bookmarks, shown", () => {
  it("draw a card: picture, title, description and the address decoded, opening the page in a new tab", () => {
    const box = shown(renderMarkdown(bookmarkQuote(full)));
    const card = box.querySelector<HTMLAnchorElement>("a.bookmark")!;
    expect(box.querySelector("blockquote")).toBeNull();
    expect(card.getAttribute("href")).toBe(WIKI);
    expect(card.getAttribute("target")).toBe("_blank");
    expect(card.getAttribute("rel")).toBe("noopener noreferrer");
    expect(card.querySelector("img")!.getAttribute("src")).toBe("/api/files/abc_123/display");
    expect(card.querySelector(".bookmark-title")!.textContent).toBe(full.title);
    expect(card.querySelector(".bookmark-desc")!.textContent).toBe(full.description);
    expect(card.querySelector(".bookmark-url")!.textContent).toBe("https://zh.wikipedia.org/zh-tw/帕斯卡");
  });

  it("name the page by its address when it has no title, and have no picture or description when it has none", () => {
    const card = shown(renderMarkdown(bookmarkQuote({ url: WIKI, title: "", description: "" }))).querySelector("a.bookmark")!;
    expect(card.querySelector(".bookmark-title")!.textContent).toBe("https://zh.wikipedia.org/zh-tw/帕斯卡");
    expect(card.querySelector("img")).toBeNull();
    expect(card.querySelector(".bookmark-desc")).toBeNull();
  });

  it("show what a title or description says as words, never as markup", () => {
    const card = shown(renderMarkdown(bookmarkQuote({ url: WIKI, title: "<img src=x onerror=alert(1)> [[abc|提及]]", description: "{{red|紅}} **粗**" })));
    expect(card.querySelector(".bookmark-title")!.textContent).toBe("<img src=x onerror=alert(1)> [[abc|提及]]");
    expect(card.querySelector(".bookmark-desc")!.textContent).toBe("{{red|紅}} **粗**");
    expect(card.querySelectorAll("img, .mention, .tc, strong")).toHaveLength(0);
  });

  it("leave a quote that is not quite a bookmark an ordinary quote", () => {
    const box = shown(renderMarkdown(`> [!BOOKMARK] ${WIKI}\n> ![](https://evil.test/a.png)`));
    expect(box.querySelector("a.bookmark")).toBeNull();
    expect(box.querySelector("blockquote")).not.toBeNull();
  });

  it("sit among the article's other blocks", () => {
    const box = shown(renderMarkdown(`前面\n\n${bookmarkQuote(full)}\n\n後面`));
    expect([...box.children].map((e) => e.tagName.toLowerCase())).toEqual(["p", "a", "p"]);
  });
});

describe("bookmarks, edited", () => {
  it("come back as they were written, around other blocks", () => {
    for (const md of [bookmarkQuote(full), bookmarkQuote({ url: WIKI, title: "", description: "" }), `前面\n\n${bookmarkQuote(full)}\n\n後面`]) {
      expect(roundTripMarkdown(md).trimEnd()).toBe(md);
    }
  });

  it("are one block the editor draws as a card", () => {
    const editor = editorWith(bookmarkQuote(full));
    try {
      expect(editor.state.doc.firstChild!.type.name).toBe("bookmark");
      expect(editor.state.doc.firstChild!.attrs).toMatchObject({ url: WIKI, title: full.title, description: full.description, image: "abc_123" });
      const card = editor.view.dom.querySelector("[data-bookmark]")!;
      expect(card.querySelector(".bookmark-title")!.textContent).toBe(full.title);
      expect(card.querySelector("img")!.getAttribute("src")).toBe("/api/files/abc_123/display");
    } finally {
      editor.destroy();
    }
  });

  it("are put in place of an empty line, filled in once the page is read, and undone in one step", () => {
    const editor = editorWith("前面\n\n\n\n後面");
    try {
      // the empty paragraph between them
      let empty = -1;
      editor.state.doc.forEach((node, pos) => { if (empty < 0 && node.type.name === "paragraph" && node.content.size === 0) empty = pos; });
      editor.commands.setTextSelection(empty + 1);
      const key = putBookmark(editor, WIKI);
      expect(editor.getMarkdown().trimEnd()).toBe(`前面\n\n${bookmarkQuote({ url: WIKI, title: "", description: "" })}\n\n後面`);
      setBookmarkPreview(editor, key, full);
      expect(editor.getMarkdown().trimEnd()).toBe(`前面\n\n${bookmarkQuote(full)}\n\n後面`);
      editor.commands.undo();
      expect(editor.getMarkdown()).not.toContain("BOOKMARK");
    } finally {
      editor.destroy();
    }
  });

  it("are put after the line the cursor is on when it has words", () => {
    const editor = editorWith("一段話");
    try {
      editor.commands.setTextSelection(2);
      putBookmark(editor, WIKI);
      expect(editor.getMarkdown().trimEnd()).toBe(`一段話\n\n${bookmarkQuote({ url: WIKI, title: "", description: "" })}`);
    } finally {
      editor.destroy();
    }
  });

  it("turn into a text link named by their title, or address", () => {
    const editor = editorWith(`${bookmarkQuote(full)}\n\n${bookmarkQuote({ url: "https://example.com/", title: "", description: "" })}`);
    try {
      bookmarkToLink(editor, 0);
      const second = editor.state.doc.child(1);
      expect(second.type.name).toBe("bookmark");
      bookmarkToLink(editor, editor.state.doc.child(0).nodeSize);
      expect(editor.getMarkdown().trimEnd()).toBe(`[帕斯卡的賭注 - 維基百科](${WIKI})\n\n[https://example.com/](https://example.com/)`);
    } finally {
      editor.destroy();
    }
  });
});

describe("pasting an address", () => {
  it("on an empty line puts it in as a link, which can be made a bookmark", async () => {
    const { pasteLink, isPastedLink } = await import("../src/reader/bookmarks");
    const editor = editorWith("前面\n\n\n\n後面");
    try {
      let empty = -1;
      editor.state.doc.forEach((node, pos) => { if (empty < 0 && node.type.name === "paragraph" && node.content.size === 0) empty = pos; });
      editor.commands.setTextSelection(empty + 1);
      const pasted = pasteLink(editor, WIKI)!;
      expect(pasted.line).toBe(empty);
      expect(editor.getMarkdown().trimEnd()).toBe(`前面\n\n[${WIKI}](${WIKI})\n\n後面`);
      expect(isPastedLink(editor, pasted.line, WIKI)).toBe(true);
      putBookmark(editor, WIKI, { replace: pasted.line });
      expect(editor.getMarkdown().trimEnd()).toBe(`前面\n\n${bookmarkQuote({ url: WIKI, title: "", description: "" })}\n\n後面`);
      expect(isPastedLink(editor, pasted.line, WIKI)).toBe(false);
    } finally {
      editor.destroy();
    }
  });

  it("anywhere else is left to the editor", async () => {
    const { pasteLink } = await import("../src/reader/bookmarks");
    const editor = editorWith("一段話");
    try {
      editor.commands.setTextSelection(2);
      expect(pasteLink(editor, WIKI)).toBeNull();
      expect(editor.getMarkdown().trimEnd()).toBe("一段話");
    } finally {
      editor.destroy();
    }
  });
});

describe("bookmarks, guarded", () => {
  it("take no picture or address from pasted HTML that is not a bookmark's own", () => {
    const evil = `<div data-bookmark="https://a.test/" data-title="t" data-image='x"><iframe src="https://evil.test/"></iframe><img src="'></div>`;
    const editor = new Editor({ extensions: editorExtensions(), content: evil });
    try {
      expect(editor.state.doc.firstChild!.type.name).toBe("bookmark");
      expect(editor.state.doc.firstChild!.attrs.image).toBeNull();
      expect(editor.view.dom.querySelector("iframe")).toBeNull();
      expect(editor.getMarkdown().trimEnd()).toBe(bookmarkQuote({ url: "https://a.test/", title: "t", description: "" }));
    } finally {
      editor.destroy();
    }
    for (const url of ["javascript:alert(1)", "https://a.test/\n> injected"]) {
      const bad = new Editor({ extensions: editorExtensions(), content: `<div data-bookmark="${url}" data-title="t"></div>` });
      try {
        expect(bad.state.doc.firstChild!.type.name).not.toBe("bookmark");
        expect(bad.getMarkdown()).not.toContain("BOOKMARK");
      } finally {
        bad.destroy();
      }
    }
  });

  it("paste back as a bookmark when copied from the reader", () => {
    const editor = new Editor({ extensions: editorExtensions(), content: renderMarkdown(bookmarkQuote(full)) });
    try {
      expect(editor.getMarkdown().trimEnd()).toBe(bookmarkQuote(full));
    } finally {
      editor.destroy();
    }
  });

  it("go after a table, never into its cells, where markdown cannot keep them", async () => {
    const { pasteLink } = await import("../src/reader/bookmarks");
    const editor = editorWith("| a | b |\n| --- | --- |\n| 1 | 2 |");
    try {
      let cell = -1;
      editor.state.doc.descendants((node, pos) => { if (cell < 0 && node.type.name === "paragraph" && node.textContent === "1") cell = pos; return true; });
      editor.commands.setTextSelection(cell + 2);
      putBookmark(editor, WIKI);
      const md = editor.getMarkdown().trimEnd();
      expect(md.endsWith(bookmarkQuote({ url: WIKI, title: "", description: "" }))).toBe(true);
      expect(md.split("\n").filter((l) => l.startsWith("|")).join("\n")).not.toContain("BOOKMARK");
      // an empty cell: a pasted address there is left to the editor
      editor.commands.setTextSelection(cell + 1);
      editor.commands.deleteRange({ from: cell + 1, to: cell + 2 });
      expect(pasteLink(editor, WIKI)).toBeNull();
    } finally {
      editor.destroy();
    }
  });

  it("are filled in when they come back by redo, after the page was read while they were undone", () => {
    const editor = editorWith("前面");
    try {
      editor.commands.setTextSelection(2);
      const key = putBookmark(editor, WIKI);
      editor.commands.undo();
      expect(setBookmarkPreview(editor, key, full)).toBe(false);
      editor.commands.redo();
      expect(editor.getMarkdown().trimEnd()).toBe(`前面\n\n${bookmarkQuote(full)}`);
      expect(editor.view.dom.querySelector("[aria-busy='true']")).toBeNull();
    } finally {
      editor.destroy();
    }
  });
});
