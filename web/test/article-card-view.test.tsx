import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ElementSummary } from "@think/shared";
import { ArticleCardView } from "../src/canvas/ArticleCardView";
import { createMentionResolver } from "../src/cards/mention-resolver";

afterEach(cleanup);
const flush = () => act(() => new Promise((r) => setTimeout(r, 5)));
const resolverOf = (answers: Record<string, ElementSummary>) =>
  createMentionResolver({ lookup: async (ids) => ids.map((id) => answers[id] ?? { status: "private", id }), setTimer: (fn) => setTimeout(fn, 0) });
const article = (id: string, label: string, folderPath = "", excerpt?: string): ElementSummary =>
  ({ status: "ok", id, kind: "article", label, folderPath, ...(excerpt ? { excerpt } : {}) });

describe("ArticleCardView (文章卡)", () => {
  it("shows its article's title, folder and excerpt, and opens the article from its title", async () => {
    const onOpen = vi.fn();
    const { container } = render(<ArticleCardView articleId="a1" onOpen={onOpen} resolver={resolverOf({ a1: article("a1", "原子習慣筆記", "讀書 / 習慣", "每天進步一點點") })} />);
    await flush();
    expect(container.querySelector(".article-card-place")!.textContent).toBe("讀書 / 習慣");
    expect(screen.getByText("每天進步一點點")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "打開文章「原子習慣筆記」" }));
    expect(onOpen).toHaveBeenCalledWith("a1");
  });

  it("says 文章 where it has no folder to name (a visitor's, or 未分類), and leaves out an excerpt it has none of", async () => {
    const { container } = render(<ArticleCardView articleId="a1" onOpen={() => {}} resolver={resolverOf({ a1: article("a1", "公開文章") })} />);
    await flush();
    expect(container.querySelector(".article-card-place")!.textContent).toBe("文章");
    expect(container.querySelector(".article-card-excerpt")).toBeNull();
  });

  it("reads 已刪除的文章 for a deleted article, and opens nothing", async () => {
    render(<ArticleCardView articleId="a1" onOpen={() => {}} resolver={resolverOf({ a1: { status: "deleted", id: "a1" } })} />);
    await flush();
    expect(screen.getByText("已刪除的文章")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("reads 找不到這篇文章 for one it cannot see, just like one that never was", async () => {
    const { container: a } = render(<ArticleCardView articleId="a1" onOpen={() => {}} resolver={resolverOf({ a1: { status: "private", id: "a1" } })} />);
    const { container: b } = render(<ArticleCardView articleId="a2" onOpen={() => {}} resolver={resolverOf({})} />);
    await flush();
    expect(screen.getAllByText("找不到這篇文章")).toHaveLength(2);
    expect(a.innerHTML).toBe(b.innerHTML);
  });
});
