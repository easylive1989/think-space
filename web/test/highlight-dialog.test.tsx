import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { HighlightItem } from "@think/shared";

const calls = vi.hoisted(() => ({
  findHighlights: vi.fn(), createHighlight: vi.fn(), editHighlight: vi.fn(), search: vi.fn(),
}));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, ...calls } };
});
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { HighlightDialog } from "../src/highlights/HighlightDialog";

const fromBook: HighlightItem = {
  highlight: {
    id: "h1", quote: "系統一運作快速", color: "pink", doc: { kind: "book", id: "b1" }, locator: { kind: "pdf", page: 2 }, where: "p.2",
    version: 1, createdAt: 1, updatedAt: 1,
  },
  label: "快思慢想 p.2", doc: { kind: "book", id: "b1", title: "快思慢想", format: "pdf" },
  placements: [{ id: "e1", spaceId: "here", spaceName: "讀書會" }, { id: "e2", spaceId: "s2", spaceName: "專案" }],
};
const typed: HighlightItem = {
  highlight: { id: "h2", quote: "習慣是複利", color: "yellow", where: "", source: "原子習慣 p.32", version: 3, createdAt: 2, updatedAt: 2 },
  label: "原子習慣 p.32", placements: [],
};

const handlers = () => ({ onClose: vi.fn<() => void>(), onPlace: vi.fn<(item: HighlightItem) => void>() });
let h: ReturnType<typeof handlers>;
const open = () => {
  h = handlers();
  render(<HighlightDialog spaceId="here" {...h} />, { wrapper: ({ children }) => <Router hook={memoryLocation({ path: "/s/here" }).hook}>{children}</Router> });
};
const rows = () => screen.getAllByRole("listitem").filter((li) => li.classList.contains("hl-item"));

beforeEach(() => { calls.findHighlights.mockResolvedValue([fromBook, typed]); });
afterEach(() => { cleanup(); vi.useRealTimers(); for (const f of Object.values(calls)) f.mockReset(); });

describe("HighlightDialog: finding", () => {
  it("lists the newest highlights with their colour, source and spaces, and puts one in", async () => {
    open();
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(calls.findHighlights).toHaveBeenCalledWith("");
    const [book, paper] = rows();
    expect(book!.querySelector(".hl-dot")!.className).toContain("hl-pink");
    expect(within(book!).getByText("快思慢想 p.2 · 2 個白板")).toBeTruthy();
    expect(within(book!).getByText("已在此白板")).toBeTruthy();
    expect(within(book!).queryByRole("button", { name: "放進來" })).toBeNull();
    expect(within(paper!).getByText("原子習慣 p.32")).toBeTruthy();
    fireEvent.click(within(paper!).getByRole("button", { name: "放進來" }));
    expect(h.onClose).toHaveBeenCalled();
    expect(h.onPlace).toHaveBeenCalledWith(typed);
  });

  it("finds them by what is typed", async () => {
    open();
    await waitFor(() => expect(rows()).toHaveLength(2));
    calls.findHighlights.mockResolvedValue([typed]);
    fireEvent.change(screen.getByRole("searchbox", { name: "搜尋畫線" }), { target: { value: "習慣" } });
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(calls.findHighlights).toHaveBeenLastCalledWith("習慣");
  });

  it("neither changes nor deletes a highlight: that is on the card wall", async () => {
    open();
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.queryByRole("button", { name: "更多" })).toBeNull();
    expect(screen.queryByRole("menuitem")).toBeNull();
    expect(screen.getByRole("link", { name: "卡片" }).getAttribute("href")).toBe("/cards");
  });
});

describe("HighlightDialog: typing one in", () => {
  it("makes one from a source typed out, and puts it in", async () => {
    open();
    fireEvent.click(screen.getByRole("tab", { name: "新增" }));
    fireEvent.click(screen.getByRole("button", { name: "建立並放進來" }));
    expect(screen.getByRole("alert").textContent).toBe("請輸入引文");
    fireEvent.change(screen.getByRole("textbox", { name: "引文" }), { target: { value: " 紙本的字 " } });
    fireEvent.click(screen.getByRole("radio", { name: "自己輸入" }));
    fireEvent.change(screen.getByRole("textbox", { name: "出處" }), { target: { value: "原子習慣 p.40" } });
    fireEvent.click(screen.getByRole("radio", { name: "綠" }));
    calls.createHighlight.mockResolvedValue(typed);
    fireEvent.click(screen.getByRole("button", { name: "建立並放進來" }));
    await waitFor(() => expect(h.onPlace).toHaveBeenCalledWith(typed));
    expect(calls.createHighlight).toHaveBeenCalledWith({ quote: "紙本的字", color: "green", source: "原子習慣 p.40" });
  });

  it("makes one from a book in the 書庫, with where in it", async () => {
    open();
    fireEvent.click(screen.getByRole("tab", { name: "新增" }));
    fireEvent.change(screen.getByRole("textbox", { name: "引文" }), { target: { value: "紙本的字" } });
    fireEvent.click(screen.getByRole("radio", { name: "書或文章" }));
    fireEvent.click(screen.getByRole("button", { name: "建立並放進來" }));
    expect(screen.getByRole("alert").textContent).toBe("請選一本書或一篇文章");
    calls.search.mockResolvedValue({
      query: "快思", spaces: [], elements: [], highlights: [],
      books: [{ book: { status: "ok", id: "b1", kind: "book", bookId: "b1", format: "pdf", label: "快思慢想" } }],
      articles: [{ article: { status: "ok", id: "a1", kind: "article", label: "快思的筆記", folderPath: "" }, snippet: { text: "", highlights: [] } }],
    });
    fireEvent.change(screen.getByRole("searchbox", { name: "搜尋書或文章" }), { target: { value: "快思" } });
    fireEvent.click(await screen.findByRole("button", { name: "書快思慢想" }));
    fireEvent.change(screen.getByRole("textbox", { name: "位置（選填）" }), { target: { value: "p.12" } });
    calls.createHighlight.mockResolvedValue(typed);
    fireEvent.click(screen.getByRole("button", { name: "建立並放進來" }));
    await waitFor(() => expect(calls.createHighlight).toHaveBeenCalledWith({
      quote: "紙本的字", color: "yellow", doc: { kind: "book", id: "b1" }, where: "p.12",
    }));
  });
});
