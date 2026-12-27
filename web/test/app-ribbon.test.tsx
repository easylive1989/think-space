import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

const mocks = vi.hoisted(() => ({ listFeeds: vi.fn(), listArticles: vi.fn(), logout: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, listFeeds: mocks.listFeeds, listArticles: mocks.listArticles } };
});
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: true, loading: false, logout: mocks.logout }) }));

import { AppRibbon } from "../src/shell/AppRibbon";
import { areaOf, totalUnread } from "../src/shell/areas";
import { refreshUnread } from "../src/shell/unread";
import { setLeaveGuard } from "../src/shell/leave-guard";
import { closeSiteSearch, SEARCH_EVENT, siteSearchOpen } from "../src/shell/search-event";
import { SIDE_EVENT, useShowsSide } from "../src/shell/side";

const feed = (unread: number) => ({ id: `f${unread}`, url: "https://x.example/rss", title: "訂閱", createdAt: 1, updatedAt: 1, unread });

function ribbonAt(path: string) {
  const at = memoryLocation({ path, record: true });
  render(<Router hook={at.hook} searchHook={at.searchHook}><AppRibbon /></Router>);
  return at;
}
const ribbon = () => screen.getByRole("navigation", { name: "功能列" });

afterEach(() => { cleanup(); for (const m of Object.values(mocks)) m.mockReset(); });
beforeEach(() => { mocks.listArticles.mockResolvedValue([]); });

describe("areas", () => {
  it("knows which area a page is in", () => {
    expect(["/spaces", "/s/abc", "/read", "/read/a1", "/inbox", "/inbox/f1", "/books", "/books/b1", "/cards", "/search", "/stats", "/login"].map(areaOf))
      .toEqual(["spaces", "spaces", "read", "read", "inbox", "inbox", "books", "books", "cards", null, null, null]);
  });

  it("adds up what waits in every subscription", () => {
    expect(totalUnread([feed(2), feed(0), feed(3)])).toBe(5);
    expect(totalUnread([])).toBe(0);
  });

});

describe("AppRibbon", () => {
  it("leads to each area, the inbox first as on a phone's tab bar, marking the one open", () => {
    mocks.listFeeds.mockResolvedValue([]);
    ribbonAt("/read/a1");
    const links = [...ribbon().querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-current")]);
    expect(links).toEqual([
      ["", "/inbox", null], ["收件匣", "/inbox", null], ["文件", "/read", "page"], ["書庫", "/books", null], ["白板", "/spaces", null], ["卡片", "/cards", null], ["", "/settings", null],
    ]);
    // the logo leads home, which is the inbox: the inbox is what is marked there
    expect(screen.getByRole("link", { name: "Think Space 首頁" }).getAttribute("href")).toBe("/inbox");
    cleanup();
    ribbonAt("/inbox");
    expect(screen.getByRole("link", { name: "Think Space 首頁" }).getAttribute("aria-current")).toBeNull();
    expect(screen.getByRole("link", { name: /^收件匣/ }).getAttribute("aria-current")).toBe("page");
    // there is no 新聞 any more (2026-11-18: the day's news is an HTML article in 文件)
    expect(screen.queryByRole("link", { name: "新聞" })).toBeNull();
  });

  it("shows how many entries wait, read after the page is drawn and again when asked or back on the tab", async () => {
    mocks.listFeeds.mockResolvedValue([feed(2), feed(3)]);
    ribbonAt("/");
    // not in the same task as the first paint
    expect(mocks.listFeeds).not.toHaveBeenCalled();
    const inbox = screen.getByRole("link", { name: /^收件匣/ });
    await waitFor(() => expect(inbox.textContent).toBe("收件匣5"));
    expect(inbox.getAttribute("aria-label")).toBe("收件匣，5 篇未讀");
    mocks.listFeeds.mockResolvedValue([feed(1)]);
    await act(async () => { refreshUnread(); });
    await waitFor(() => expect(inbox.textContent).toBe("收件匣1"));
    mocks.listFeeds.mockResolvedValue([]);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(inbox.textContent).toBe("收件匣"));
    expect(inbox.getAttribute("aria-label")).toBeNull();
  });

  it("shows no count on 文件 and never reads the articles for one (未分類 is not a to-do list any more)", async () => {
    mocks.listFeeds.mockResolvedValue([feed(2)]);
    mocks.listArticles.mockResolvedValue([{ id: "a1" }, { id: "a3" }]);
    ribbonAt("/spaces");
    const docs = screen.getByRole("link", { name: "文件" });
    await waitFor(() => expect(screen.getByRole("link", { name: /^收件匣/ }).textContent).toBe("收件匣2"));
    expect(docs.textContent).toBe("文件");
    expect(docs.getAttribute("aria-label")).toBeNull();
    expect(mocks.listArticles).not.toHaveBeenCalled();
  });

  it("shows or hides the page's side column from the item of the area open, when the page has one", async () => {
    mocks.listFeeds.mockResolvedValue([]);
    const at = ribbonAt("/read/a1");
    let asked = 0;
    const claim = (e: Event) => { asked++; e.preventDefault(); };
    window.addEventListener(SIDE_EVENT, claim);
    fireEvent.click(screen.getByRole("link", { name: "文件" }));
    await act(async () => {});
    expect(asked).toBe(1);
    expect(at.history!.at(-1)).toBe("/read/a1");
    // another area is gone to, not asked about
    fireEvent.click(screen.getByRole("link", { name: "白板" }));
    await waitFor(() => expect(at.history!.at(-1)).toBe("/spaces"));
    expect(asked).toBe(1);
    window.removeEventListener(SIDE_EVENT, claim);
    // a page without one (a canvas): its area's item goes to the area
    act(() => at.navigate("/s/abc"));
    fireEvent.click(screen.getByRole("link", { name: "白板" }));
    await waitFor(() => expect(at.history!.at(-1)).toBe("/spaces"));
    expect(at.history!.filter((p) => p === "/spaces").length).toBe(2);
  });

  it("says on the area's item whether the page's side column is shown, when the page has one", () => {
    mocks.listFeeds.mockResolvedValue([]);
    function Side({ shown }: { shown: boolean }) { useShowsSide(shown); return null; }
    const at = memoryLocation({ path: "/read/a1" });
    const { rerender } = render(<Router hook={at.hook}><AppRibbon /><Side shown={true} /></Router>);
    const read = screen.getByRole("link", { name: "文件" });
    expect([read.getAttribute("aria-expanded"), read.title]).toEqual(["true", "收起側欄"]);
    expect(screen.getByRole("link", { name: "白板" }).getAttribute("aria-expanded")).toBeNull();
    rerender(<Router hook={at.hook}><AppRibbon /><Side shown={false} /></Router>);
    expect([read.getAttribute("aria-expanded"), read.title]).toEqual(["false", "打開側欄"]);
    rerender(<Router hook={at.hook}><AppRibbon /></Router>);
    expect([read.getAttribute("aria-expanded"), read.title]).toEqual([null, ""]);
  });

  it("asks the page to search, or opens the site's search box when it cannot: never a page of its own", async () => {
    mocks.listFeeds.mockResolvedValue([]);
    const at = ribbonAt("/");
    const claim = (e: Event) => e.preventDefault();
    window.addEventListener(SEARCH_EVENT, claim);
    fireEvent.click(screen.getByRole("button", { name: "搜尋" }));
    await act(async () => {});
    expect(siteSearchOpen()).toBe(false);
    window.removeEventListener(SEARCH_EVENT, claim);
    fireEvent.click(screen.getByRole("button", { name: "搜尋" }));
    expect(siteSearchOpen()).toBe(true);
    expect(at.history!.at(-1)).toBe("/");
    closeSiteSearch();
  });

  it("has no ＋ of its own: each page adds its own things (新增白板, the tree's ＋ 新增, 管理訂閱)", () => {
    mocks.listFeeds.mockResolvedValue([]);
    ribbonAt("/s/abc");
    expect(screen.queryByRole("button", { name: "新增" })).toBeNull();
    // only 搜尋; the light of where the changes are (SyncLight) is the dot on 設定's gear
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["搜尋"]);
    expect(screen.getByRole("link", { name: /^設定（同步狀態：/ }).getAttribute("href")).toBe("/settings");
  });

  it("opens 設定 at its foot, the only thing there (帳號 and 同步與備份 are in it), through the page's guard", async () => {
    mocks.listFeeds.mockResolvedValue([]);
    const at = ribbonAt("/s/abc");
    let answer = false;
    const release = setLeaveGuard(async () => answer);
    const gear = () => screen.getByRole("link", { name: /^設定/ });
    fireEvent.click(gear());
    await act(async () => {});
    expect(at.history!.at(-1)).toBe("/s/abc");
    answer = true;
    fireEvent.click(gear());
    await waitFor(() => expect(at.history!.at(-1)).toBe("/settings"));
    expect(gear().getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("link", { name: "帳號" })).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
    release();
  });

  it("leaves a page only when the page lets it (a canvas with changes not saved)", async () => {
    mocks.listFeeds.mockResolvedValue([]);
    const at = ribbonAt("/s/abc");
    let answer = false;
    const asked: string[] = [];
    const release = setLeaveGuard(async (why) => { asked.push(why); return answer; });
    fireEvent.click(screen.getByRole("link", { name: "文件" }));
    await act(async () => {});
    expect(at.history!.at(-1)).toBe("/s/abc");
    answer = true;
    fireEvent.click(screen.getByRole("link", { name: "文件" }));
    await waitFor(() => expect(at.history!.at(-1)).toBe("/read"));
    expect(asked).toEqual(["leave", "leave"]);
    release();
    // a click meant for a new tab is the browser's
    const ctrl = fireEvent.click(screen.getByRole("link", { name: "白板" }), { ctrlKey: true });
    expect(ctrl).toBe(true);
  });
});
