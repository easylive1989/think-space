import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { editorExtensions } from "../src/cards/markdown";
import { innermostList, linkHref } from "../src/reader/ArticleToolbar";

describe("a link typed into the toolbar", () => {
  it("keeps http(s) and mailto, and gives a bare address https://", () => {
    expect(linkHref("https://example.com/a")).toBe("https://example.com/a");
    expect(linkHref("mailto:a@b.c")).toBe("mailto:a@b.c");
    expect(linkHref("example.com/a")).toBe("https://example.com/a");
    expect(linkHref("localhost:3000/x")).toBe("https://localhost:3000/x");
    expect(linkHref("//example.com")).toBe("https://example.com");
    expect(linkHref("  ")).toBeNull();
  });

  it("refuses other schemes", () => {
    for (const bad of ["javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,x", "vbscript:x"]) expect(linkHref(bad)).toBeNull();
  });
});

describe("the list buttons", () => {
  const at = (markdown: string, text: string) => {
    const editor = new Editor({ extensions: editorExtensions(), content: markdown, contentType: "markdown" });
    let pos = -1;
    editor.state.doc.descendants((node, p) => {
      if (pos < 0 && node.isText && node.text!.includes(text)) pos = p + node.text!.indexOf(text) + 1;
    });
    editor.commands.setTextSelection(pos);
    try {
      return innermostList(editor);
    } finally {
      editor.destroy();
    }
  };

  it("show only the innermost list the cursor is in", () => {
    expect(at("1. 外層\n   - 內層", "內層")).toBe("bulletList");
    expect(at("- 外層\n  1. 內層", "內層")).toBe("orderedList");
    expect(at("1. 外層\n   - 內層", "外層")).toBe("orderedList");
    expect(at("- 一項", "一項")).toBe("bulletList");
    expect(at("一段", "一段")).toBeNull();
  });
});
