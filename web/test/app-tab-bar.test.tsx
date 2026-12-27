import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

const mocks = vi.hoisted(() => ({ listFeeds: vi.fn(), logout: vi.fn(), owner: true }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, listFeeds: mocks.listFeeds } };
});
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: mocks.owner, loading: false, logout: mocks.logout }) }));

import { AppTabBar } from "../src/shell/AppTabBar";
import { onPaper, shellOf } from "../src/shell/areas";
import { refreshUnread } from "../src/shell/unread";
import { SiteHeader } from "../src/pages/SiteHeader";
import { closeSiteSearch, siteSearchOpen } from "../src/shell/search-event";

const feed = (id: string, unread: number) => ({ id, url: "https://x.example/rss", title: id, createdAt: 1, updatedAt: 1, unread });

function at(path: string, page: React.ReactNode) {
  const location = memoryLocation({ path, record: true });
  render(<Router hook={location.hook} searchHook={location.searchHook}>{page}</Router>);
  return location;
}

afterEach(async () => {
  cleanup();
  mocks.owner = true;
  mocks.listFeeds.mockReset().mockResolvedValue([]);
  await act(async () => { refreshUnread(); });
  mocks.logout.mockReset();
});

describe("AppTabBar's 文件", () => {
  it("is named 文件 and has no count", () => {
    at("/spaces", <AppTabBar />);
    const docs = within(screen.getByRole("navigation", { name: "分頁列" })).getByRole("link", { name: "文件" });
    expect(docs.textContent).toBe("文件");
    expect(docs.getAttribute("aria-label")).toBeNull();
  });
});

describe("shellOf", () => {
  it("gives the owner the ribbon on every page but signing in, and the phone's tab bar off a canvas too", () => {
    expect(shellOf(true, "/spaces")).toEqual({ ribbon: true, tabs: true });
    expect(shellOf(true, "/read/a1")).toEqual({ ribbon: true, tabs: true });
    expect(shellOf(true, "/inbox")).toEqual({ ribbon: true, tabs: true });
    expect(shellOf(true, "/search")).toEqual({ ribbon: true, tabs: true });
    expect(shellOf(true, "/books")).toEqual({ ribbon: true, tabs: true });
    // a canvas and an open book keep the whole phone screen
    expect(shellOf(true, "/s/abc")).toEqual({ ribbon: true, tabs: false });
    expect(shellOf(true, "/books/b1")).toEqual({ ribbon: true, tabs: false });
    expect(shellOf(true, "/login")).toEqual({ ribbon: false, tabs: false });
    // allowing the Claude connector is a page of its own, like signing in
    expect(shellOf(true, "/oauth/authorize")).toEqual({ ribbon: false, tabs: false });
    // so is the privacy policy (Google's consent screen links to it)
    expect(shellOf(true, "/privacy")).toEqual({ ribbon: false, tabs: false });
    // and the open source licenses, which it links to
    expect(shellOf(true, "/licenses")).toEqual({ ribbon: false, tabs: false });
  });

  it("gives a visitor neither", () => {
    for (const path of ["/", "/s/abc", "/search", "/login"]) expect(shellOf(false, path)).toEqual({ ribbon: false, tabs: false });
  });
});

describe("onPaper", () => {
  it("puts the owner's pages on the paper, but a canvas, an open book and the reading area", () => {
    for (const path of ["/", "/spaces", "/inbox", "/books", "/books/listed/b1", "/cards", "/search", "/settings", "/settings/backup"]) {
      expect(onPaper(true, path), path).toBe(true);
    }
    // these keep the whole window; the reading area draws its own paper
    for (const path of ["/s/abc", "/books/b1", "/read", "/read/a1", "/login", "/privacy"]) expect(onPaper(true, path), path).toBe(false);
    expect(onPaper(false, "/")).toBe(false);
  });
});

describe("AppTabBar", () => {
  const tabs = () => screen.getByRole("navigation", { name: "分頁列" });

  it("leads to each area, the inbox first, marking the one open; 搜尋 is in the header, not here (2026-12-12)", () => {
    at("/inbox/f1", <AppTabBar />);
    expect([...tabs().querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-current")]))
      .toEqual([["收件匣", "/inbox", "page"], ["文件", "/read", null], ["書庫", "/books", null], ["白板", "/spaces", null], ["卡片", "/cards", null]]);
    // every area keeps its name for a screen reader, even where only its icon shows
    for (const name of ["文件", "書庫", "白板", "卡片"]) expect(within(tabs()).getByRole("link", { name })).toBeTruthy();
    expect(within(tabs()).queryByRole("button")).toBeNull();
  });

  it("says how many entries wait in the inbox", async () => {
    mocks.listFeeds.mockResolvedValue([feed("a", 3), feed("b", 2)]);
    at("/", <AppTabBar />);
    await act(async () => { refreshUnread(); });
    const inbox = within(tabs()).getByRole("link", { name: "收件匣，5 篇未讀" });
    expect(inbox.textContent).toBe("收件匣5");
  });

  it("goes where it leads", () => {
    const location = at("/", <AppTabBar />);
    fireEvent.click(within(tabs()).getByRole("link", { name: "文件" }));
    expect(location.history.at(-1)).toBe("/read");
  });
});

describe("SiteHeader on a phone", () => {
  it("is one line for the owner: the page's name, 搜尋 and the account, with no links the tab bar has", () => {
    at("/read", <SiteHeader title="文件" />);
    const header = document.querySelector<HTMLElement>(".site-header")!;
    expect(within(header).getByText("文件").classList.contains("header-title")).toBe(true);
    // the logo leads home, to 統計
    expect(within(header).getByRole("link", { name: "Think Space 首頁" }).getAttribute("href")).toBe("/inbox");
    expect(within(header).queryByRole("link", { name: "收件匣" })).toBeNull();
    expect(within(header).queryByRole("link", { name: "文件" })).toBeNull();
    expect(within(header).queryByRole("button", { name: "登出" })).toBeNull();
  });

  it("has 搜尋, opening the search box over the page (on the tab bar until 2026-12-12)", () => {
    const location = at("/read/a1", <SiteHeader title="文件" />);
    const header = document.querySelector<HTMLElement>(".site-header")!;
    const search = within(header).getByRole("button", { name: "搜尋" });
    expect(search.getAttribute("aria-haspopup")).toBe("dialog");
    fireEvent.click(search);
    expect(siteSearchOpen()).toBe(true);
    expect(location.history.at(-1)).toBe("/read/a1");
    closeSiteSearch();
  });

  it("has no ＋ and no menu: 搜尋, then 設定's gear, with the light's dot (帳號 and 同步與備份 are in 設定)", async () => {
    const location = at("/read", <SiteHeader title="文件" />);
    const header = document.querySelector<HTMLElement>(".site-header")!;
    expect(within(header).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["搜尋"]);
    expect(within(header).getAllByRole("link").map((a) => a.getAttribute("href")).slice(-1)).toEqual(["/settings"]);
    expect(within(header).queryByRole("link", { name: "帳號" })).toBeNull();
    fireEvent.click(within(header).getByRole("link", { name: /^設定（同步狀態/ }));
    await waitFor(() => expect(location.history.at(-1)).toBe("/settings"));
  });

  it("shows the owner the brand leading home, and a visitor only the brand and 登入", () => {
    at("/spaces", <SiteHeader />);
    const own = document.querySelector<HTMLElement>(".site-header")!;
    expect(within(own).getByRole("link", { name: "Think Space" }).getAttribute("href")).toBe("/");
    cleanup();
    mocks.owner = false;
    at("/", <SiteHeader />);
    const header = document.querySelector<HTMLElement>(".site-header")!;
    expect(within(header).getAllByRole("link").map((a) => a.textContent)).toEqual(["Think Space", "登入"]);
    expect(within(header).queryByRole("button")).toBeNull();
  });
});
