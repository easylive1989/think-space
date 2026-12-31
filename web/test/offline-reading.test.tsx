import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const server = vi.hoisted(() => ({ me: vi.fn() }));
vi.mock("../src/api/client", async (original) => ({ ...(await original<object>()), api: { me: server.me } }));

import { ApiError } from "../src/api/client";
import { withoutTheServers } from "../src/offline/OfflineArticle";
import { KeptInstead } from "../src/offline/KeptInstead";
import * as shelf from "../src/offline/shelf";
import { OfflineSettings } from "../src/pages/OfflineSettings";
import { OfflinePage } from "../src/pages/OfflinePage";

const comesBack = (owner = true) => {
  server.me.mockResolvedValue({ owner });
  return act(async () => { window.dispatchEvent(new Event("online")); });
};
const goTo = (path: string) => window.history.replaceState(null, "", path);

beforeEach(async () => {
  indexedDB = new IDBFactory();
  server.me.mockReset().mockRejectedValue(new ApiError(0, "network", null));
  await shelf.turnOffline(true);
  await shelf.keepArticle({ id: "a", place: "docs", version: 1, savedAt: Date.now(), title: "讀過的", html: "<p>內文 <a class=\"mention mention-article\" data-mention=\"b\">另一篇</a><a class=\"mention mention-space\" data-mention=\"s\">白板</a></p>", highlights: [], sourceUrl: "https://www.example.com/x", summary: "大意在此" });
  await shelf.keepArticle({ id: "b", place: "inbox", version: 1, savedAt: Date.now(), title: "收件匣的", html: "<p>信</p>", highlights: [] });
});
afterEach(async () => { cleanup(); goTo("/"); await shelf.turnOffline(false); });

describe("the site with no network, on a device that keeps articles", () => {
  it("lists them at any address, and opens one; back online, the article stays until asked", async () => {
    goTo("/spaces");
    const reload = vi.fn();
    render(<OfflinePage reload={reload} />);
    fireEvent.click(await screen.findByRole("link", { name: /讀過的.*example\.com/ }));
    expect(await screen.findByRole("heading", { name: "讀過的" })).toBeTruthy();
    expect(screen.getByText("大意在此")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/現在離線.*只能讀/);
    expect(location.pathname).toBe("/read/a");
    await comesBack();
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "換成最新的內容" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("lists those the owner put here apart from those read last", async () => {
    await shelf.holdArticle("b");
    render(<OfflinePage reload={() => {}} />);
    const held = await screen.findByRole("region", { name: /留在這台裝置的文章/ });
    expect([...held.querySelectorAll("b")].map((b) => b.textContent)).toEqual(["收件匣的"]);
    expect([...screen.getByRole("region", { name: /最近讀過的文章/ }).querySelectorAll("b")].map((b) => b.textContent)).toEqual(["讀過的"]);
  });

  it("goes from one to another it mentions, and back to the list says what is not here", async () => {
    goTo("/read/a");
    render(<OfflinePage reload={() => {}} />);
    fireEvent.click(await screen.findByText("白板"));
    expect(screen.getByText("這個要連上網路才打得開。")).toBeTruthy();
    expect(location.pathname).toBe("/read/a");
    fireEvent.click(await screen.findByText("另一篇"));
    expect(await screen.findByText("信")).toBeTruthy();
    act(() => { window.history.pushState(null, "", "/read/not-kept"); });
    expect(await screen.findByText(/這一頁沒有留在這台裝置/)).toBeTruthy();
    expect(screen.getAllByRole("link")).toHaveLength(2);
  });

  it("opens the site by itself from the list, and drops the article when the server says it is nobody", async () => {
    const reload = vi.fn();
    render(<OfflinePage reload={reload} />);
    await screen.findByRole("link", { name: /讀過的/ });
    await comesBack();
    expect(reload).toHaveBeenCalledTimes(1);
    cleanup();
    server.me.mockRejectedValue(new ApiError(0, "network", null));
    goTo("/read/a");
    render(<OfflinePage reload={reload} />);
    await screen.findByText("大意在此");
    await comesBack(false);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
    expect(await shelf.keptArticles()).toEqual([]);
  });
});

describe("an article the server could not be asked for", () => {
  it("is this device's copy, or what the page says", async () => {
    const onBack = vi.fn();
    const { rerender } = render(<KeptInstead key="a" id="a" offline onBack={onBack}>載入失敗</KeptInstead>);
    expect(await screen.findByText("大意在此")).toBeTruthy();
    await comesBack();
    fireEvent.click(screen.getByRole("button", { name: "換成最新的內容" }));
    expect(onBack).toHaveBeenCalledTimes(1);
    rerender(<KeptInstead key="c" id="c" offline onBack={onBack}>載入失敗</KeptInstead>);
    expect(await screen.findByText("載入失敗")).toBeTruthy();
  });

  it("is not that copy when the server answered that something is wrong, and is gone once it says it is nobody", async () => {
    const onBack = vi.fn();
    const { rerender } = render(<KeptInstead key="1" id="a" offline={false} onBack={onBack}>載入失敗</KeptInstead>);
    expect(screen.getByText("載入失敗")).toBeTruthy();
    rerender(<KeptInstead key="2" id="a" offline onBack={onBack}>載入失敗</KeptInstead>);
    await screen.findByText("大意在此");
    await comesBack(false);
    expect(await screen.findByText("載入失敗")).toBeTruthy();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(await shelf.keptArticles()).toEqual([]);
  });

  it("has the pictures this device kept, by addresses that go with the page", async () => {
    const made = vi.fn(() => "blob:kept"), gone = vi.fn();
    Object.assign(URL, { createObjectURL: made, revokeObjectURL: gone });
    vi.stubGlobal("fetch", async () => new Response(new Uint8Array(9), { headers: { "content-type": "image/webp" } }));
    await shelf.keepArticle({ id: "p", place: "docs", version: 1, savedAt: Date.now(), title: "有圖", html: '<p><img src="/api/files/pic/display" alt=""><img src="https://x.example/a.png"></p>', highlights: [] });
    vi.unstubAllGlobals();
    const { container } = render(<KeptInstead id="p" offline onBack={() => {}}>載入失敗</KeptInstead>);
    await waitFor(() => expect([...container.querySelectorAll("img")].map((i) => i.getAttribute("src"))).toEqual(["blob:kept"]));
    expect(container.querySelectorAll(".media-gone")).toHaveLength(1);
    cleanup();
    expect(gone).toHaveBeenCalledWith("blob:kept");
  });

  it("has a gray box for what only a server has", () => {
    const html = withoutTheServers('<p>字<img src="https://x.example/a.png"></p><video src="/api/videos/v"></video><iframe src="/api/pages/p"></iframe><div class="board-embed" data-board-embed="s"></div>');
    expect(html).not.toMatch(/src=|data-board-embed/);
    expect(html.match(/media-gone/g)).toHaveLength(4);
  });
});

describe("設定 › 離線閱讀", () => {
  it("says what is kept, clears it, and turns it off", async () => {
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => ({ active: {} }) } });
    render(<OfflineSettings />);
    expect(await screen.findByText(/留了 2 篇/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清掉離線內容" }));
    expect(await screen.findByText(/已經清掉了/)).toBeTruthy();
    expect(await shelf.keptArticles()).toEqual([]);
    expect(shelf.offlineOn()).toBe(true);
    const box = () => screen.getByRole("checkbox") as HTMLInputElement;
    await waitFor(() => expect(box().disabled).toBe(false));
    fireEvent.click(box());
    await waitFor(() => expect(box().checked).toBe(false));
    await waitFor(() => expect(shelf.offlineOn()).toBe(false));
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  });

  it("cannot be turned on in a browser that does not open the site offline", async () => {
    await shelf.turnOffline(false);
    render(<OfflineSettings />);
    expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toMatch(/iOS 27/);
  });
});
