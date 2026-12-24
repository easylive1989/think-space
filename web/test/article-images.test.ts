import { ApiError } from "../src/api/client";
import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import { editorExtensions } from "../src/cards/markdown";
import { imagesOf, insertImages } from "../src/reader/article-images";

const file = (name: string, type: string) => new File(["x"], name, { type });

describe("article images", () => {
  it("keeps only images and videos among the files", () => {
    expect(imagesOf([file("a.png", "image/png"), file("b.txt", "text/plain"), file("c.gif", "image/gif"), file("d.mov", "video/quicktime")]).map((f) => f.name))
      .toEqual(["a.png", "c.gif", "d.mov"]);
    expect(imagesOf(null)).toEqual([]);
  });

  it("puts uploaded images into the article as markdown images", async () => {
    const editor = new Editor({ extensions: editorExtensions(), content: "前面", contentType: "markdown" });
    editor.commands.setTextSelection(3);
    let n = 0;
    const result = await insertImages(editor, [file("a.png", "image/png"), file("b.png", "image/png")], async () => ({ id: `f${++n}` }));
    expect(result).toEqual({ inserted: 2, failed: 0, full: false });
    expect(editor.getMarkdown()).toBe("前面![](/api/files/f1/display)![](/api/files/f2/display)");
    editor.destroy();
  });

  it("uploads videos as videos", async () => {
    const editor = new Editor({ extensions: editorExtensions(), content: "", contentType: "markdown" });
    const result = await insertImages(editor, [file("a.mp4", "video/mp4"), file("b.png", "image/png")],
      { image: async () => ({ id: "img" }), video: async () => ({ id: "vid" }) });
    expect(result).toEqual({ inserted: 2, failed: 0, full: false });
    expect(editor.getMarkdown()).toBe("![](/api/videos/vid)![](/api/files/img/display)");
    editor.destroy();
  });

  it("skips an image whose upload fails and still adds the rest", async () => {
    const editor = new Editor({ extensions: editorExtensions(), content: "", contentType: "markdown" });
    let n = 0;
    const result = await insertImages(editor, [file("a.png", "image/png"), file("b.png", "image/png")], async () => {
      if (++n === 1) throw new Error("too big");
      return { id: "ok" };
    });
    expect(result).toEqual({ inserted: 1, failed: 1, full: false });
    expect(editor.getMarkdown()).toBe("![](/api/files/ok/display)");
    editor.destroy();
  });

  it("follows the text typed or deleted while an upload runs", async () => {
    const editor = new Editor({ extensions: editorExtensions(), content: "前後", contentType: "markdown" });
    let release!: () => void;
    const done = insertImages(editor, [file("a.png", "image/png")], () => new Promise((r) => { release = () => r({ id: "f1" }); }), 2);
    editor.commands.insertContentAt(1, "最");
    release();
    await done;
    expect(editor.getMarkdown()).toBe("最前![](/api/files/f1/display)後");
    editor.destroy();
  });

  it("says when an upload was refused for the account's quota (多帳號 Task 6)", async () => {
    const editor = new Editor({ extensions: editorExtensions(), content: "", contentType: "markdown" });
    const result = await insertImages(editor, [file("a.png", "image/png")], async () => {
      throw new ApiError(413, "quota_exceeded", { error: "quota_exceeded" });
    });
    expect(result).toEqual({ inserted: 0, failed: 1, full: true });
  });

  it("still puts the image in when the place it was dropped was deleted", async () => {
    const editor = new Editor({ extensions: editorExtensions(), content: "一二三四五", contentType: "markdown" });
    let release!: () => void;
    const done = insertImages(editor, [file("a.png", "image/png")], () => new Promise((r) => { release = () => r({ id: "f1" }); }), 6);
    editor.commands.setContent("一", { contentType: "markdown" });
    release();
    expect(await done).toEqual({ inserted: 1, failed: 0, full: false });
    expect(editor.getMarkdown()).toContain("![](/api/files/f1/display)");
    editor.destroy();
  });

  it("counts what could not go in once the editor closed as failed", async () => {
    const editor = new Editor({ extensions: editorExtensions(), content: "", contentType: "markdown" });
    let release!: () => void;
    const done = insertImages(editor, [file("a.png", "image/png"), file("b.png", "image/png")],
      () => new Promise((r) => { release = () => r({ id: "f1" }); }));
    editor.destroy();
    release();
    expect(await done).toEqual({ inserted: 0, failed: 2, full: false });
  });
});
