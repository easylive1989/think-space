import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Route, Router, Switch } from "wouter";
import { memoryLocation } from "wouter/memory-location";

const mocks = vi.hoisted(() => ({
  listFeeds: vi.fn(), inbox: vi.fn(), skipInboxItem: vi.fn(), readInboxItem: vi.fn(), keepInboxItem: vi.fn(), clipInboxItem: vi.fn(),
  inboxArticle: vi.fn(async (_id: string): Promise<unknown> => { throw new Error("offline"); }), handledInbox: vi.fn(), restoreInboxItem: vi.fn(), listFeedGroups: vi.fn(), updateFeed: vi.fn(), inboxSources: vi.fn(), listFolders: vi.fn(),
}));
const clipper = vi.hoisted(() => ({ grabVideo: vi.fn() }));
vi.mock("../src/reader/clipper-bridge", async (orig) => ({ ...(await orig<object>()), ...clipper }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, ...mocks } };
});
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: true, loading: false, logout: async () => {} }) }));

import { InboxPage } from "../src/reader/InboxPage";
import { articleLeft } from "../src/reader/inbox-left";
import { takeAhead } from "../src/reader/read-ahead";
import { ApiError } from "../src/api/client";

const feed = (id: string, title: string, unread: number, groupId?: string) =>
  ({ id, url: `https://${id}.example/rss`, title, createdAt: 1, updatedAt: 1, unread, ...(groupId ? { groupId } : {}) });
const group = (id: string, name: string) => ({ id, name, createdAt: 1, updatedAt: 1 });
const entry = (id: string, title: string, feedId = "f1", feedTitle = "部落格") =>
  ({ id, origin: "feed" as const, feedId, feedTitle, url: `https://x.example/${id}`, title, summary: "", fetchedAt: 1, publishedAt: new Date(2026, 9, 1, 12).getTime() });

function open(path: string) {
  const at = memoryLocation({ path, record: true });
  render(<Router hook={at.hook} searchHook={at.searchHook}><Switch>
    <Route path="/inbox/saved/:source?">{(params) => <InboxPage source={params.source ?? null} />}</Route>
    <Route path="/inbox/read/:id">{(params) => <p>讀 {params.id}</p>}</Route>
    <Route path="/inbox/:feedId?">{(params) => <InboxPage params={params} />}</Route>
  </Switch></Router>);
  return at;
}

beforeEach(() => {
  mocks.listFeedGroups.mockResolvedValue([]);
  mocks.inboxSources.mockResolvedValue([{ source: null, unread: 0 }]);
  mocks.listFolders.mockResolvedValue([]);
});

afterEach(() => {
  localStorage.clear();
  cleanup();
  for (const m of [...Object.values(mocks), clipper.grabVideo]) m.mockReset();
});

describe("InboxPage", () => {
  it("is the inbox: every subscription's entries in one list, as the server orders them (newest first)", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 1), feed("f2", "週報", 1)]);
    mocks.inbox.mockResolvedValue([entry("i2", "新的一篇", "f2", "週報"), entry("i1", "第一篇")]);
    open("/inbox");
    expect(await screen.findByRole("heading", { level: 1, name: "收件匣" })).toBeTruthy();
    await screen.findByText("新的一篇");
    expect(mocks.inbox).toHaveBeenCalledWith({});
    const items = [...document.querySelectorAll(".inbox-item")];
    expect(items.map((i) => i.querySelector(".inbox-title")!.textContent)).toEqual(["新的一篇", "第一篇"]);
    expect(items.map((i) => i.querySelector(".inbox-meta-text")!.textContent!.split(" · ")[0])).toEqual(["週報", "部落格"]);
    // no section per subscription
    expect(screen.queryByRole("button", { name: /全部略過/ })).toBeNull();
  });

  it("does not take counts asked for before a skip as the counts after it, nor ask for an empty list again and again", async () => {
    mocks.listFeeds.mockResolvedValue([]);
    let late!: (counts: unknown) => void;
    mocks.inboxSources.mockReturnValueOnce(new Promise((ok) => { late = ok; })).mockResolvedValue([{ source: "早報", unread: 1 }]);
    const item = { id: "s1", origin: "saved", source: "早報", url: "", title: "最後一篇", summary: "", fetchedAt: 1 };
    mocks.inbox.mockResolvedValueOnce([item]).mockResolvedValue([]);
    mocks.skipInboxItem.mockResolvedValue({});
    open(`/inbox/saved/${encodeURIComponent("早報")}`);
    fireEvent.click(await screen.findByRole("button", { name: "略過" }));
    await act(async () => { late([{ source: "早報", unread: 1 }]); await new Promise((r) => setTimeout(r, 100)); });
    expect(mocks.inbox.mock.calls.length).toBeLessThan(5);
  });

  it("marks podcast episodes with how long they run", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "Pod", 3)]);
    mocks.inbox.mockResolvedValue([
      { ...entry("i1", "長的", "f1", "Pod"), audio: { durationSec: 4385 } },
      { ...entry("i2", "沒長度", "f1", "Pod"), audio: {} },
      entry("i3", "文章", "f1", "Pod"),
    ]);
    open("/inbox");
    await screen.findByText("長的");
    const metas = [...document.querySelectorAll(".inbox-item .inbox-meta-text")].map((m) => m.textContent!.split(" · ").slice(2).join(" · "));
    expect(metas).toEqual(["🎧 73 分鐘", "🎧 音檔", ""]);
  });

  it("shows an entry's image, and drops it when it does not load", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 2)]);
    mocks.inbox.mockResolvedValue([{ ...entry("i1", "有圖"), image: "https://cdn.example/1.jpg" }, entry("i2", "沒圖")]);
    open("/inbox");
    await screen.findByText("有圖");
    const images = document.querySelectorAll<HTMLImageElement>(".inbox-item img.inbox-image");
    expect([...images].map((i) => i.getAttribute("src"))).toEqual(["https://cdn.example/1.jpg"]);
    expect(images[0]!.getAttribute("loading")).toBe("lazy");
    expect(images[0]!.getAttribute("referrerpolicy")).toBe("no-referrer");
    fireEvent.error(images[0]!);
    expect(document.querySelector(".inbox-item img.inbox-image")).toBeNull();
  });

  it("puts an entry's picture beside its words and its buttons under them", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 1)]);
    mocks.inbox.mockResolvedValue([{ ...entry("i1", "有圖"), image: "https://cdn.example/1.jpg" }]);
    open("/inbox");
    await screen.findByText("有圖");
    const item = document.querySelector(".inbox-item")!;
    // the picture is the item's own cell (a thumbnail on the right), not part of the words
    expect([...item.children].map((c) => c.className)).toEqual(["inbox-entry", "inbox-actions", "inbox-image"]);
  });

  it("shows one subscription at /inbox/<id>, and goes back to all of them from the side column", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 1)]);
    mocks.inbox.mockResolvedValue([entry("i1", "第一篇")]);
    const at = open("/inbox/f1");
    expect(await screen.findByRole("heading", { level: 1, name: "部落格" })).toBeTruthy();
    expect(await screen.findByText("第一篇")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("navigation", { name: "訂閱" })).getByRole("link", { name: /^全部/ }));
    expect(at.history!.at(-1)).toBe("/inbox");
    expect(await screen.findByRole("heading", { level: 1, name: "收件匣" })).toBeTruthy();
    expect(await screen.findByText("第一篇")).toBeTruthy();
    expect(mocks.inbox).toHaveBeenLastCalledWith({});
  });

  it("opens the subscriptions over a narrower page from its own button, closing on a pick with the focus on the heading", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 1)]);
    mocks.inbox.mockResolvedValue([entry("i1", "第一篇")]);
    open("/inbox");
    const page = () => document.querySelector(".inbox-page")!.className;
    fireEvent.click(await screen.findByRole("button", { name: "所有訂閱" }));
    expect(page()).toContain("side-open");
    fireEvent.click(await screen.findByRole("link", { name: /^部落格/ }));
    expect(page()).not.toContain("side-open");
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
    vi.unstubAllGlobals();
  });

  it("has the ribbon count again after an entry leaves", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 1)]);
    mocks.inbox.mockResolvedValue([entry("i1", "第一篇")]);
    mocks.skipInboxItem.mockResolvedValue(undefined);
    open("/inbox");
    fireEvent.click(await screen.findByRole("button", { name: "略過" }));
    await waitFor(() => expect(screen.queryByText("第一篇")).toBeNull());
    // the page's own list, then the ribbon's count
    await waitFor(() => expect(mocks.listFeeds.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it("reads a YouTube video through the clipper extension, never by the server fetching it, and stays in the list until 閱讀 again", async () => {
    const video = { ...entry("v1", "好影片"), url: "https://www.youtube.com/watch?v=abc" };
    mocks.listFeeds.mockResolvedValue([feed("f1", "頻道", 1)]);
    mocks.inbox.mockResolvedValue([video]);
    const at = open("/inbox");
    // without the extension it says so, and nothing is read
    const { ClipperError } = await import("../src/reader/clipper-bridge");
    clipper.grabVideo.mockRejectedValue(new ClipperError("missing"));
    fireEvent.click(await screen.findByRole("button", { name: "閱讀" }));
    expect((await screen.findByRole("alert")).textContent).toContain("剪輯擴充功能");
    expect(mocks.readInboxItem).not.toHaveBeenCalled();
    expect(mocks.clipInboxItem).not.toHaveBeenCalled();
    // with it, the page it clipped goes to the entry's clip
    clipper.grabVideo.mockResolvedValue({ title: "好影片 - YouTube", html: "<html>逐字稿</html>" });
    mocks.clipInboxItem.mockResolvedValue({ article: { id: "a1", title: "好影片" }, inDocs: false });
    fireEvent.click(screen.getByRole("button", { name: "閱讀" }));
    // it stays in the list, its card saying its full text is fetched; 閱讀 again reads it
    await screen.findByRole("button", { name: "已抓全文" });
    expect(at.history!.at(-1)).toBe("/inbox");
    fireEvent.click(screen.getByRole("button", { name: "閱讀" }));
    await waitFor(() => expect(at.history!.at(-1)).toBe("/inbox/read/a1"));
    expect(clipper.grabVideo).toHaveBeenCalledWith("https://www.youtube.com/watch?v=abc");
    expect(mocks.clipInboxItem).toHaveBeenCalledWith("v1", { title: "好影片 - YouTube", html: "<html>逐字稿</html>" });
    expect(mocks.readInboxItem).not.toHaveBeenCalled();
  });

  it("says what went wrong when the extension could not clip the video, and the entry stays", async () => {
    const { ClipperError } = await import("../src/reader/clipper-bridge");
    mocks.listFeeds.mockResolvedValue([feed("f1", "頻道", 1)]);
    mocks.inbox.mockResolvedValue([{ ...entry("v1", "好影片"), url: "https://youtu.be.example/x" }, { ...entry("v2", "短片"), url: "https://m.youtube.com/shorts/xyz" }]);
    clipper.grabVideo.mockRejectedValue(new ClipperError("timeout"));
    mocks.readInboxItem.mockResolvedValue({ article: { id: "a1", title: "別的" }, inDocs: false });
    open("/inbox");
    const [, shortButton] = await screen.findAllByRole("button", { name: "閱讀" });
    fireEvent.click(shortButton!);
    expect((await screen.findByRole("alert")).textContent).toContain("YouTube");
    expect(screen.getByText("短片")).toBeTruthy();
    expect(mocks.clipInboxItem).not.toHaveBeenCalled();
    // anything else is read by the server as before
    fireEvent.click(screen.getAllByRole("button", { name: "閱讀" })[0]!);
    await waitFor(() => expect(mocks.readInboxItem).toHaveBeenCalledWith("v1"));
  });

  it("says when what 閱讀 fetched was put in 文件 before, and it leaves the inbox", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 1)]);
    mocks.inbox.mockResolvedValue([entry("i1", "第一篇")]);
    mocks.readInboxItem.mockResolvedValue({ article: { id: "a9", title: "第一篇" }, inDocs: true });
    const at = open("/inbox");
    fireEvent.click(await screen.findByRole("button", { name: "閱讀" }));
    expect(await screen.findByText(/之前已經放到文件了：第一篇/)).toBeTruthy();
    expect(screen.queryByText("第一篇")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "打開" }));
    expect(at.history!.at(-1)).toBe("/read/a9");
  });

  it("reads an entry whose article it already holds without asking for it again", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 1)]);
    mocks.inbox.mockResolvedValue([{ ...entry("i1", "Narwhals"), article: { id: "a1", title: "獨角鯨", inboxSince: Date.now(), translatedAt: 5 } }]);
    const at = open("/inbox");
    // translated: its Chinese title, the original's under it
    expect(await screen.findByRole("link", { name: "獨角鯨" })).toBeTruthy();
    expect(screen.getByText("Narwhals").className).toContain("inbox-original-title");
    expect(screen.getByText("已翻譯")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "獨角鯨" }));
    await waitFor(() => expect(at.history!.at(-1)).toBe("/inbox/read/a1"));
    expect(mocks.readInboxItem).not.toHaveBeenCalled();
  });

  it("lists what was sent in at /inbox/saved, 存網址 always in the side column", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 0)]);
    mocks.inboxSources.mockResolvedValue([{ source: null, unread: 1 }, { source: "每日新聞", unread: 2 }]);
    mocks.inbox.mockResolvedValue([{ id: "s1", origin: "saved", url: "https://x.example/s1", title: "存的", summary: "", fetchedAt: 1,
      article: { id: "s1", title: "存的", inboxSince: Date.now() } }]);
    open("/inbox/saved");
    expect(await screen.findByRole("heading", { level: 1, name: "存網址" })).toBeTruthy();
    expect(await screen.findByText("存的")).toBeTruthy();
    expect(mocks.inbox).toHaveBeenCalledWith({ source: null });
    const side = screen.getByRole("navigation", { name: "訂閱" });
    expect(within(side).getByRole("link", { name: "存網址，1 篇未讀" }).getAttribute("href")).toBe("/inbox/saved");
    expect(within(side).getByRole("link", { name: "每日新聞，2 篇未讀" }).getAttribute("href")).toBe("/inbox/saved/%E6%AF%8F%E6%97%A5%E6%96%B0%E8%81%9E");
    expect(within(side).getByRole("link", { name: "全部，3 篇未讀" })).toBeTruthy();
    expect(document.querySelector(".inbox-item .inbox-meta-text")!.textContent).toMatch(/^存網址 · /);
  });

  it("keeps 存網址 in the side column under 全部, and lists what was sent in and dealt with at /inbox/saved?show=all", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 0)]);
    mocks.inboxSources.mockResolvedValue([{ source: null, unread: 1 }, { source: "每日新聞", unread: 0 }]);
    mocks.inbox.mockResolvedValue([{ id: "s1", origin: "saved", url: "https://x.example/s1", title: "等著的", summary: "", fetchedAt: 3,
      article: { id: "s1", title: "等著的", inboxSince: Date.now() } }]);
    mocks.handledInbox.mockImplementation(async (state: string) => state === "skipped"
      ? [{ id: "s2", origin: "saved", url: "", title: "略過的", summary: "", fetchedAt: 2, handledAt: 2 }]
      : [{ id: "s3", origin: "saved", url: "", title: "放進去的", summary: "", fetchedAt: 1, handledAt: 1, articleId: "s3" }]);
    open("/inbox/saved?show=all");
    expect(await screen.findByText("略過的")).toBeTruthy();
    expect(mocks.handledInbox).toHaveBeenCalledWith("skipped", { source: null });
    expect(mocks.handledInbox).toHaveBeenCalledWith("saved", { source: null });
    expect(mocks.inbox).toHaveBeenCalledWith({ source: null });
    expect(screen.getByRole("heading", { level: 1, name: "存網址" })).toBeTruthy();
    const views = screen.getByRole("navigation", { name: "收件匣檢視" });
    expect(within(views).getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")]))
      .toEqual([["待處理", "/inbox/saved"], ["全部", "/inbox/saved?show=all"]]);
    expect(views.querySelector('[aria-current="page"]')!.textContent).toBe("全部");
    const cards = [...document.querySelectorAll(".inbox-item")];
    expect(cards.map((c) => c.querySelector(".inbox-title")!.textContent)).toEqual(["等著的", "略過的", "放進去的"]);
    const side = screen.getByRole("navigation", { name: "訂閱" });
    expect(within(side).getByRole("link", { name: "存網址，1 篇未讀" }).getAttribute("href")).toBe("/inbox/saved?show=all");
    expect(within(side).getByRole("link", { name: "每日新聞" }).getAttribute("href")).toBe("/inbox/saved/%E6%AF%8F%E6%97%A5%E6%96%B0%E8%81%9E?show=all");
  });

  it("lists what waits, what was skipped and what was kept at ?show=all, newest first, each saying where it stands", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 1)]);
    const at10 = (d: number) => new Date(2026, 9, d, 12).getTime();
    mocks.inbox.mockResolvedValue([{ ...entry("i0", "等著的"), publishedAt: at10(3) }]);
    mocks.handledInbox.mockImplementation(async (state: string) => state === "skipped"
      ? [{ ...entry("i1", "略過的一篇"), publishedAt: at10(4), handledAt: new Date(2026, 10, 2, 9).getTime() }]
      : [{ ...entry("i2", "存過的"), publishedAt: at10(2), articleId: "a2", handledAt: 1 }]);
    const at = open("/inbox?show=all");
    expect(await screen.findByText("略過的一篇")).toBeTruthy();
    expect(await screen.findByText("等著的")).toBeTruthy();
    expect(mocks.handledInbox).toHaveBeenCalledWith("skipped", {});
    expect(mocks.handledInbox).toHaveBeenCalledWith("saved", {});
    const views = screen.getByRole("navigation", { name: "收件匣檢視" });
    expect(within(views).getAllByRole("link").map((l) => l.textContent)).toEqual(["待處理", "全部"]);
    expect(views.querySelector('[aria-current="page"]')!.textContent).toBe("全部");
    // the filter is 待處理's alone
    expect(screen.queryByRole("group", { name: "篩選" })).toBeNull();
    const cards = () => [...document.querySelectorAll(".inbox-item")];
    expect(cards().map((c) => c.querySelector(".inbox-title")!.textContent)).toEqual(["略過的一篇", "等著的", "存過的"]);
    expect(cards()[0]!.querySelector(".inbox-meta")!.textContent).toContain("略過於 11/2");
    expect(cards()[0]!.textContent).toContain("已略過");
    expect(cards()[1]!.textContent).toContain("還剩");
    expect(cards()[2]!.textContent).toContain("已放到文件");
    // the side column stays on what is shown
    expect(screen.getByRole("link", { name: /^部落格/ }).getAttribute("href")).toBe("/inbox/f1?show=all");

    // a skipped one goes back: everything is read again
    mocks.restoreInboxItem.mockResolvedValue(undefined);
    fireEvent.click(within(cards()[0] as HTMLElement).getByRole("button", { name: "移回收件匣" }));
    await waitFor(() => expect(mocks.restoreInboxItem).toHaveBeenCalledWith("i1"));
    await waitFor(() => expect(mocks.listFeeds.mock.calls.length).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(mocks.handledInbox.mock.calls.length).toBeGreaterThanOrEqual(4));

    // one kept opens its article in 文件
    fireEvent.click(screen.getByRole("button", { name: "打開文章" }));
    expect(at.history!.at(-1)).toBe("/read/a2");
  });

  it("takes the old ?show=skipped and ?show=saved to 全部, one subscription's alone", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 0)]);
    mocks.inbox.mockResolvedValue([]);
    mocks.handledInbox.mockResolvedValue([]);
    open("/inbox/f1?show=saved");
    expect(await screen.findByText("這個訂閱最近 30 天沒有文章。")).toBeTruthy();
    expect(mocks.handledInbox).toHaveBeenCalledWith("skipped", { feedId: "f1" });
    expect(mocks.inbox).toHaveBeenCalledWith({ feedId: "f1" });
    expect(screen.getByRole("navigation", { name: "收件匣檢視" }).querySelector('[aria-current="page"]')!.textContent).toBe("全部");
  });

  it("skipping a card under 全部 keeps it there, as skipped", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 1)]);
    mocks.inbox.mockResolvedValue([entry("i0", "等著的")]);
    mocks.handledInbox.mockResolvedValue([]);
    mocks.skipInboxItem.mockResolvedValue(undefined);
    open("/inbox?show=all");
    fireEvent.click(await screen.findByRole("button", { name: "略過" }));
    mocks.handledInbox.mockImplementation(async (state: string) => (state === "skipped" ? [{ ...entry("i0", "等著的"), handledAt: 1 }] : []));
    await waitFor(() => expect(document.querySelector(".inbox-item")?.textContent).toContain("已略過"));
    expect(screen.getByRole("button", { name: "移回收件匣" })).toBeTruthy();
  });

  describe("groups of subscriptions", () => {
    const side = () => screen.getByRole("navigation", { name: "訂閱" });
    const part = (name: string) => within(side()).getByRole("group", { name });
    const feeds = () => [feed("f1", "Flutter Blog", 2, "g1"), feed("f2", "Android", 1, "g1"), feed("f3", "五點", 4)];

    it("lists the subscriptions under their groups, each folding away with how many wait, the ungrouped last", async () => {
      mocks.listFeeds.mockResolvedValue(feeds());
      mocks.listFeedGroups.mockResolvedValue([group("g1", "技術"), group("g2", "空的")]);
      // the whole inbox is what the counts are read from
      mocks.inbox.mockResolvedValue([entry("i1", "一", "f1"), entry("i2", "二", "f1"), entry("i3", "三", "f2"), entry("i4", "四", "f3")]);
      open("/inbox");
      const toggle = await within(side()).findByRole("button", { name: /^技術/ });
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      await waitFor(() => expect(toggle.textContent).toContain("3"));
      expect(within(part("技術")).getAllByRole("link").map((l) => l.querySelector(".inbox-side-name")!.textContent)).toEqual(["Android", "Flutter Blog"]);
      expect(within(part("未分組")).getByRole("link", { name: /^五點/ })).toBeTruthy();
      expect(within(part("空的")).queryAllByRole("link")).toEqual([]);
      fireEvent.click(toggle);
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(within(part("技術")).queryByRole("link", { name: /Android/ })).toBeNull();
      expect(JSON.parse(localStorage.getItem("think.inbox.collapsed")!)).toEqual(["g1"]);
    });

    it("stays one plain list without groups", async () => {
      mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 1)]);
      mocks.inbox.mockResolvedValue([]);
      open("/inbox");
      await within(side()).findByRole("link", { name: /^部落格/ });
      expect(within(side()).queryByRole("group")).toBeNull();
      expect(within(side()).queryByRole("button", { name: /未分組/ })).toBeNull();
    });

    it("moves a subscription into the group it is dropped on", async () => {
      mocks.listFeeds.mockResolvedValue(feeds());
      mocks.listFeedGroups.mockResolvedValue([group("g1", "技術"), group("g2", "中文")]);
      mocks.inbox.mockResolvedValue([]);
      mocks.updateFeed.mockResolvedValue(feed("f3", "五點", 4, "g2"));
      open("/inbox");
      const link = await within(side()).findByRole("link", { name: /^五點/ });
      const dataTransfer = { data: {} as Record<string, string>, types: [] as string[], effectAllowed: "", dropEffect: "",
        setData(type: string, v: string) { this.data[type] = v; this.types.push(type); }, getData(type: string) { return this.data[type] ?? ""; } };
      fireEvent.dragStart(link, { dataTransfer });
      fireEvent.dragOver(part("中文"), { dataTransfer });
      expect(part("中文").classList.contains("drop-target")).toBe(true);
      // not where it already is
      fireEvent.dragOver(part("未分組"), { dataTransfer });
      expect(part("未分組").classList.contains("drop-target")).toBe(false);
      fireEvent.drop(part("中文"), { dataTransfer });
      fireEvent.dragEnd(link, { dataTransfer });
      expect(mocks.updateFeed).toHaveBeenCalledWith("f3", { groupId: "g2" });
      await waitFor(() => expect(within(part("中文")).getByRole("link", { name: /^五點/ })).toBeTruthy());
    });
  });

  it("the side column stays as an article is read from the list, and one skipped there is gone from it", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 2)]);
    mocks.inbox.mockResolvedValue([{ ...entry("i1", "第一篇"), article: { id: "a1", title: "第一篇", inboxSince: 1 } }, entry("i2", "第二篇")]);
    const at = memoryLocation({ path: "/inbox", record: true });
    render(<Router hook={at.hook} searchHook={at.searchHook}><Switch>
      <Route path="/inbox/read/:id">{(params) => <InboxPage reading={<p>讀 {params.id}</p>} />}</Route>
      <Route path="/inbox/:feedId?">{(params) => <InboxPage params={params} />}</Route>
    </Switch></Router>);
    const side = (await screen.findByText("部落格", { selector: ".inbox-side-name" })).closest("nav")!;
    await screen.findByText("第二篇");
    act(() => at.navigate("/inbox/read/a1"));
    expect(screen.getByText("讀 a1")).toBeTruthy();
    expect(screen.queryByText("第二篇")).toBeNull();
    expect(side.isConnected).toBe(true);
    // read again on the way back: meanwhile the list has all but the one skipped
    mocks.inbox.mockClear().mockImplementation(() => new Promise(() => {}));
    act(() => { articleLeft("a1", "skipped"); at.navigate("/inbox"); });
    expect(side.isConnected).toBe(true);
    expect([...document.querySelectorAll(".inbox-title")].map((e) => e.textContent)).toEqual(["第二篇"]);
    await waitFor(() => expect(mocks.inbox).toHaveBeenCalled());
  });

  it("opened again from another area, the list it had is there at once, without what was put in 文件 meanwhile", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 2)]);
    mocks.inbox.mockResolvedValue([{ ...entry("i1", "第一篇"), article: { id: "a1", title: "第一篇", inboxSince: 1 } }, entry("i2", "第二篇")]);
    open("/inbox");
    await screen.findByText("第二篇");
    act(() => { articleLeft("a1", "skipped"); });
    cleanup();
    mocks.listFeeds.mockImplementation(() => new Promise(() => {}));
    open("/inbox");
    expect([...document.querySelectorAll(".inbox-title")].map((e) => e.textContent)).toEqual(["第二篇"]);
  });

  it("keeps and shows nothing once the server says there is no session", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 1)]);
    mocks.inboxSources.mockResolvedValue([{ source: "早報", unread: 1 }]);
    mocks.inbox.mockResolvedValue([entry("i1", "第一篇")]);
    open("/inbox");
    await screen.findByText("第一篇");
    await screen.findByText("早報");
    cleanup();
    const over = new ApiError(401, "unauthorized", null);
    for (const m of [mocks.listFeeds, mocks.inbox, mocks.inboxSources, mocks.listFeedGroups]) m.mockRejectedValue(over);
    open("/inbox");
    await waitFor(() => expect(screen.queryByText("早報")).toBeNull());
    expect(screen.queryByText("第一篇")).toBeNull();
    expect(screen.queryByText("部落格")).toBeNull();
  });

  it("the list stays until the article pressed is read; the last one pressed opens, and none after going elsewhere", async () => {
    const read = (id: string, title: string) => ({ ...entry(id, title), article: { id: `a-${id}`, title, inboxSince: 1 } });
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 2)]);
    mocks.inbox.mockResolvedValue([read("i1", "第一篇"), read("i2", "第二篇")]);
    const answers: Record<string, () => void> = {};
    mocks.inboxArticle.mockImplementation((id: string) => new Promise((r) => { answers[id] = () => r({ id, title: id, body: "" }); }));
    const at = open("/inbox");
    const title = (name: string) => screen.getByText(name, { selector: ".inbox-title" });
    fireEvent.click(await screen.findByText("第一篇", { selector: ".inbox-title" }));
    fireEvent.click(title("第二篇"));
    await act(async () => answers["a-i1"]!());
    expect(at.history).toEqual(["/inbox"]);
    expect(title("第一篇")).toBeTruthy();
    await act(async () => answers["a-i2"]!());
    expect(at.history).toEqual(["/inbox", "/inbox/read/a-i2"]);
    expect(takeAhead("a-i2")?.id).toBe("a-i2");

    act(() => at.navigate("/inbox"));
    fireEvent.click(await screen.findByText("第一篇", { selector: ".inbox-title" }));
    act(() => at.navigate("/inbox/f1"));
    await act(async () => answers["a-i1"]!());
    expect(at.history.at(-1)).toBe("/inbox/f1");
    expect(takeAhead("a-i1")).toBeUndefined();
  });

  it("goes to the article's page when it takes long to read", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", 1)]);
    mocks.inbox.mockResolvedValue([{ ...entry("i1", "第一篇"), article: { id: "a1", title: "第一篇", inboxSince: 1 } }]);
    mocks.inboxArticle.mockImplementation(() => new Promise(() => {}));
    const at = open("/inbox");
    fireEvent.click(await screen.findByText("第一篇", { selector: ".inbox-title" }));
    await waitFor(() => expect(at.history.at(-1)).toBe("/inbox/read/a1"));
  });
});
