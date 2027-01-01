import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ listSpaces: vi.fn(), articleRelations: vi.fn(), placeArticle: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, ...mocks } };
});
import { ApiError } from "../src/api/client";
import { PlaceArticleDialog } from "../src/reader/PlaceArticleDialog";

const board = (id: string, name: string, updatedAt: number, kind?: string) => ({ id, name, updatedAt, createdAt: 1, ...(kind ? { kind } : {}) });
const show = () => render(<PlaceArticleDialog articleId="a" title="責任" onClose={() => {}} />);
const names = async () => (await screen.findAllByRole("option")).map((o) => o.textContent);
const chosen = () => screen.getByRole("option", { selected: true }).textContent;
const go = () => fireEvent.click(screen.getByRole("button", { name: "放進去" }));

beforeEach(() => {
  mocks.listSpaces.mockResolvedValue([board("s1", "讀書計畫", 1), board("s2", "工作的原則", 3), board("s3", "職涯回顧", 4), board("m", "一張心智圖", 9, "mindmap")]);
  mocks.articleRelations.mockResolvedValue({ mentions: [], mentionedBy: [
    { status: "ok", id: "e", kind: "reading", spaceId: "s3", spaceName: "職涯回顧", label: "文章卡" },
    // a sticky only mentioning the article is no card of it
    { status: "ok", id: "f", kind: "sticky", spaceId: "s1", spaceName: "讀書計畫", label: "字" },
  ] });
});
afterEach(() => { cleanup(); for (const m of Object.values(mocks)) m.mockReset(); });

describe("PlaceArticleDialog (插入白板)", () => {
  it("lists the free boards, changed last first, and passes over the one it is on", async () => {
    show();
    expect(await names()).toEqual(["職涯回顧已在此白板", "工作的原則", "讀書計畫"]);
    expect(chosen()).toBe("工作的原則");
    fireEvent.click(screen.getByRole("option", { name: /職涯回顧/ }));
    expect(chosen()).toBe("工作的原則");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    expect(chosen()).toBe("讀書計畫");
    mocks.placeArticle.mockResolvedValue({ elementId: "x", revision: 2 });
    go();
    expect((await screen.findByRole("status")).textContent).toContain("已把「責任」放進「讀書計畫」");
    expect(mocks.placeArticle.mock.calls).toEqual([["s1", "a"]]);
    expect(screen.getByRole("link", { name: "打開白板" }).getAttribute("href")).toBe("/s/s1");
  });

  it("finds a board by its name, and says when none matches", async () => {
    show();
    await names();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "讀書" } });
    expect(await names()).toEqual(["讀書計畫"]);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "沒有" } });
    expect(screen.getByRole("status").textContent).toBe("找不到符合「沒有」的白板");
    expect(screen.getByRole("button", { name: "放進去" }).hasAttribute("disabled")).toBe(true);
  });

  it("says so when there is no free board", async () => {
    mocks.listSpaces.mockResolvedValue([board("m", "一張心智圖", 9, "mindmap")]);
    show();
    expect(await screen.findByText("還沒有自由白板，先到白板頁建立一個。")).toBeTruthy();
  });

  it("keeps the choice after a failure, and takes one there already as done", async () => {
    show();
    await names();
    mocks.placeArticle.mockRejectedValueOnce(new ApiError(500, "internal", null));
    go();
    expect((await screen.findByRole("alert")).textContent).toBe("沒有放進去，請稍後再試。");
    expect(chosen()).toBe("工作的原則");
    mocks.placeArticle.mockRejectedValueOnce(new ApiError(404, "not_found", null));
    go();
    expect(await screen.findByText("找不到這個白板，可能已經刪除。請選另一個。")).toBeTruthy();
    mocks.placeArticle.mockRejectedValueOnce(new ApiError(409, "already_in_space", null));
    go();
    expect((await screen.findByRole("status")).textContent).toContain("放進「工作的原則」");
  });
});
