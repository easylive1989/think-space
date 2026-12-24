import { describe, it, expect } from "vitest";
import { appendToArticle, articleTitle, editArticle, moveArticle, newArticle, setArticleAudio, setArticleSource } from "../../src/domain/article";
import { canSeeArticle } from "../../src/domain/viewer";

describe("articles", () => {
  it("are created at version 1, unfiled unless given a folder", () => {
    expect(newArticle("a1", { title: "筆記", body: "內容" }, 5)).toEqual({
      id: "a1", title: "筆記", body: "內容", version: 1, createdAt: 5, updatedAt: 5,
    });
    expect(newArticle("a2", { title: "T", body: "", folderId: "f", sourceUrl: "https://x.test/a" }, 5))
      .toMatchObject({ folderId: "f", sourceUrl: "https://x.test/a" });
  });

  it("take their title from the first line of the body when none is given", () => {
    expect(articleTitle("  標題 ", "內文")).toBe("標題");
    expect(articleTitle("", "\n## 第一段標題\n內文")).toBe("第一段標題");
    expect(articleTitle(undefined, "[[x|某張卡]] 的心得")).toBe("某張卡 的心得");
    expect(articleTitle(undefined, "")).toBe("未命名");
    expect(Array.from(articleTitle(undefined, "長".repeat(300))).length).toBe(200);
  });

  it("are edited only from the version the server holds", () => {
    const a = newArticle("a1", { title: "T", body: "old" }, 5);
    expect(editArticle(a, { body: "new" }, 1, 9)).toEqual({ ok: true, article: { ...a, body: "new", version: 2, updatedAt: 9 } });
    expect(editArticle({ ...a, version: 3 }, { body: "new" }, 2, 9)).toEqual({ ok: false, conflict: { version: 3 } });
  });

  it("keep their title when an edit leaves it blank", () => {
    const a = newArticle("a1", { title: "T", body: "old" }, 5);
    expect(editArticle(a, { title: "  " }, 1, 9)).toMatchObject({ ok: true, article: { title: "T" } });
    expect(editArticle(a, { title: "新" }, 1, 9)).toMatchObject({ ok: true, article: { title: "新" } });
  });

  it("move between folders without a version check and without counting as an edit", () => {
    const a = newArticle("a1", { title: "T", body: "x" }, 5);
    expect(moveArticle(a, "f")).toEqual({ ...a, folderId: "f" });
    expect(moveArticle({ ...a, folderId: "f" }, null)).toEqual(a);
  });

  it("gets or loses its audio without counting as an edit", () => {
    const a = newArticle("a1", { title: "T", body: "x" }, 5);
    expect(setArticleAudio(a, "https://cdn.example/a.mp3")).toEqual({ ...a, audioUrl: "https://cdn.example/a.mp3" });
    expect(setArticleAudio({ ...a, audioUrl: "https://cdn.example/a.mp3" }, null)).toEqual(a);
  });

  it("gets or loses where it came from without counting as an edit", () => {
    const a = newArticle("a1", { title: "T", body: "x" }, 5);
    expect(setArticleSource(a, "https://example.com/a")).toEqual({ ...a, sourceUrl: "https://example.com/a" });
    expect(setArticleSource({ ...a, sourceUrl: "https://example.com/a" }, null)).toEqual(a);
  });

  it("are seen by the owner only", () => {
    const a = newArticle("a1", { title: "T", body: "x" }, 5);
    expect(canSeeArticle("owner")).toBe(true);
    expect(canSeeArticle("visitor")).toBe(false);
    expect(a).not.toHaveProperty("isPublic");
  });
});

describe("words put at the end of an article (送到文章)", () => {
  it("follow what it holds after a blank line, whatever version the sender saw", () => {
    const a = { ...newArticle("a1", { title: "T", body: "前面的話。\n\n\n" }, 5), version: 4 };
    expect(appendToArticle(a, "> 引文", 9)).toEqual({ ...a, body: "前面的話。\n\n> 引文\n", version: 5, updatedAt: 9 });
    expect(appendToArticle(newArticle("a2", { title: "T", body: "  " }, 5), "> 引文", 9).body).toBe("> 引文\n");
  });

  it("go only into a markdown article, and only while it fits", () => {
    expect(() => appendToArticle(newArticle("h", { body: "", html: { html: "<p>x</p>" } }, 5), "> q", 9)).toThrow("html_article");
    expect(() => appendToArticle({ ...newArticle("p", { title: "T", body: "x" }, 5), format: "pdf" }, "> q", 9)).toThrow("pdf_article");
    expect(() => appendToArticle(newArticle("a", { title: "T", body: "長".repeat(1_400_000) }, 5), "> q", 9)).toThrow("too_long");
  });
});

describe("HTML articles", () => {
  const page = { html: "<style>p{}</style><h1>日報</h1><p>x</p>", title: "2026-11-18 日報" };

  it("keep the cleaned page as their body, named by it unless a title is given", () => {
    expect(newArticle("a1", { body: "", html: page }, 5)).toEqual({
      id: "a1", title: "2026-11-18 日報", body: page.html, format: "html", version: 1, createdAt: 5, updatedAt: 5,
    });
    expect(newArticle("a1", { title: " 我的標題 ", body: "", html: page }, 5).title).toBe("我的標題");
    expect(newArticle("a1", { body: "", html: { html: "<p>x</p>" } }, 5).title).toBe("未命名");
  });

  it("are replaced by HTML only, and a markdown article by markdown only", () => {
    const a = newArticle("a1", { body: "", html: page }, 5);
    expect(editArticle(a, { html: { html: "<p>new</p>", title: "別的" } }, 1, 9))
      .toEqual({ ok: true, article: { ...a, body: "<p>new</p>", version: 2, updatedAt: 9 } });
    expect(() => editArticle(a, { body: "# md" }, 1, 9)).toThrow("html_article");
    const md = newArticle("m1", { title: "T", body: "x" }, 5);
    expect(() => editArticle(md, { html: page }, 1, 9)).toThrow("not_html");
  });
});
