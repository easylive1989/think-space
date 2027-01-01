import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ArticleTop } from "../src/reader/ArticleTop";
import { HTML_ARTICLE_SANDBOX, HtmlArticleView, htmlArticleDocument } from "../src/reader/HtmlArticleView";

afterEach(cleanup);

const article = { id: "a1", title: "2026-11-18 日報", body: "<style>h1{color:red}</style><h1>日報</h1>", format: "html" as const, version: 1, createdAt: 1, updatedAt: 1 };

describe("an HTML article", () => {
  it("is its page in a frame that runs nothing, its links opening in a new tab", () => {
    const { container } = render(<HtmlArticleView article={article} />);
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe(HTML_ARTICLE_SANDBOX);
    expect(frame.getAttribute("sandbox")).not.toContain("allow-scripts");
    expect(frame.getAttribute("srcdoc")).toBe(htmlArticleDocument(article.body, window.innerHeight));
    expect(frame.getAttribute("title")).toBe("2026-11-18 日報");
const doc = htmlArticleDocument("<p>x</p>", 800);
    expect(doc.startsWith('<!doctype html><html><head><meta charset="utf-8"><base target="_blank"></head><body><p>x</p>')).toBe(true);
  });

  it("measures vh by the window, not by the frame, which is as tall as the page", () => {
    const at = (body: string) => htmlArticleDocument(body, 800);
    expect(at("<style>body{min-height:100vh}</style>")).toContain("<style>body{min-height:800px}</style>");
    expect(at("<style>.a{margin:-10vh 0;height:calc(100dvh - 2.5svh)}</style>")).toContain(".a{margin:-80px 0;height:calc(800px - 20px)}");
    expect(at('<main class="x" style="min-height:50vh">x</main>')).toContain('<main class="x" style="min-height:400px">x</main>');
    // a name, another unit and the words of the page stay as they are
    expect(at("<style>.h-100vh{width:50vw}</style><p>用 100vh 排版</p>")).toContain("<style>.h-100vh{width:50vw}</style><p>用 100vh 排版</p>");
  });

  it("has no scroll up and down of its own, after the page's styles so it wins", () => {
    const doc = htmlArticleDocument("<style>html,body{height:100%;overflow-x:hidden}</style><p>x</p>", 800);
    expect(doc.lastIndexOf("overflow-y:hidden!important")).toBeGreaterThan(doc.indexOf("<p>x</p>"));
  });

  it("offers no 編輯, 來源網址 nor 發佈日期; moving, the link and deleting stay", () => {
    const h = { onEdit: vi.fn(), onMove: vi.fn(), onPlace: vi.fn(), onSource: vi.fn(), onCopyLink: vi.fn(), onDelete: vi.fn(), onPublication: vi.fn() };
    render(<ArticleTop path={["新聞"]} readOnly {...h} />);
    expect(screen.queryByRole("button", { name: "編輯" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "更多動作" }));
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["移到資料夾…", "插入白板…", "複製連結", "刪除"]);
  });
});
