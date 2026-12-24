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
    expect(frame.getAttribute("srcdoc")).toBe(htmlArticleDocument(article.body));
    expect(frame.getAttribute("title")).toBe("2026-11-18 日報");
    expect(htmlArticleDocument("<p>x</p>")).toBe('<!doctype html><html><head><meta charset="utf-8"><base target="_blank"></head><body><p>x</p></body></html>');
  });

  it("offers no 編輯, 來源網址 nor 發佈日期; moving, the link and deleting stay", () => {
    const h = { onEdit: vi.fn(), onMove: vi.fn(), onSource: vi.fn(), onCopyLink: vi.fn(), onDelete: vi.fn(), onPublication: vi.fn() };
    render(<ArticleTop path={["新聞"]} readOnly {...h} />);
    expect(screen.queryByRole("button", { name: "編輯" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "更多動作" }));
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["移到資料夾…", "複製連結", "刪除"]);
  });
});
