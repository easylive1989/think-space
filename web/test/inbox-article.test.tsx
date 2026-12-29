import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Route, Router, Switch } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { INBOX_DAYS } from "@think/shared";

const mocks = vi.hoisted(() => ({
  inboxArticle: vi.fn(), keepInboxItem: vi.fn(), skipInboxItem: vi.fn(), listFolders: vi.fn(), transcriptionProgress: vi.fn(),
  listFeeds: vi.fn(), inboxSources: vi.fn(), listArticles: vi.fn(), lookup: vi.fn(),
  translateArticle: vi.fn(), translationProgress: vi.fn(), cancelTranslation: vi.fn(), aiSettings: vi.fn(),
}));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, ...mocks } };
});
/** this browser's vault */
const vault = vi.hoisted(() => ({ keys: {} as Record<string, string> }));
vi.mock("../src/settings/browser-keys", () => ({
  browserKeys: async () => vault.keys,
  missingKeys: async (owners: string[]) => owners.filter((o) => !vault.keys[o]),
}));
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: true, loading: false, logout: async () => {} }) }));

import { ApiError } from "../src/api/client";
import { openedFrom } from "../src/reader/inbox-back";
import { InboxArticle } from "../src/reader/InboxArticle";
import { shellOf } from "../src/shell/areas";

const DAY = 86_400_000;
const held = (extra: Record<string, unknown> = {}) => ({
  id: "a1", title: "獨角鯨", body: "獨角鯨住在北極。", sourceUrl: "https://x.example/narwhal", version: 1, createdAt: 1, updatedAt: 1,
  inboxSince: Date.now() - (INBOX_DAYS - 2) * DAY - 1000, inboxSource: "部落格", ...extra,
});

function open(path: string) {
  const at = memoryLocation({ path, record: true });
  render(<Router hook={at.hook} searchHook={at.searchHook}><Switch>
    <Route path="/inbox/read/:id">{(params) => <InboxArticle articleId={params.id} />}</Route>
    <Route path="/read/:id">{(params) => <p>文件 {params.id}</p>}</Route>
    <Route path="/inbox">收件匣頁</Route>
  </Switch></Router>);
  return at;
}

beforeEach(() => {
  mocks.listFolders.mockResolvedValue([{ id: "d1", name: "讀書", createdAt: 1, updatedAt: 1 }]);
  mocks.transcriptionProgress.mockResolvedValue({ state: "idle" });
  mocks.listFeeds.mockResolvedValue([]);
  mocks.inboxSources.mockResolvedValue([]);
  mocks.listArticles.mockResolvedValue([]);
  mocks.lookup.mockResolvedValue([]);
  mocks.translationProgress.mockResolvedValue({ state: "idle" });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vault.keys = {}; for (const m of Object.values(mocks)) m.mockReset(); });

describe("an article read in the inbox", () => {
  it("is the article alone, with 放到文件, 略過 and ↗, and how long it stays", async () => {
    mocks.inboxArticle.mockResolvedValue(held());
    open("/inbox/read/a1");
    expect(await screen.findByText("獨角鯨住在北極。")).toBeTruthy();
    expect(mocks.inboxArticle).toHaveBeenCalledWith("a1");
    const note = screen.getByRole("note");
    expect(note.textContent).toContain("還剩 2 天");
    expect(note.className).toContain("soon");
    expect(screen.getAllByRole("button", { name: "放到文件" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "略過" })).toHaveLength(2);
    expect(screen.getByRole("link", { name: "在新分頁打開原文" }).getAttribute("href")).toBe("https://x.example/narwhal");
    // nothing of 文件's
    expect(screen.queryByRole("button", { name: /編輯/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /公開|白板/ })).toBeNull();
    expect(document.querySelector(".reader-side-wrap, .reader-tree")).toBeNull();
  });

  it("is put in 文件 in the folder picked, then read there", async () => {
    mocks.inboxArticle.mockResolvedValue(held());
    mocks.keepInboxItem.mockResolvedValue({ existing: false, article: held({ folderId: "d1" }) });
    const at = open("/inbox/read/a1");
    fireEvent.click((await screen.findAllByRole("button", { name: "放到文件" }))[0]!);
    fireEvent.click(await screen.findByRole("menuitem", { name: "讀書" }));
    await waitFor(() => expect(mocks.keepInboxItem).toHaveBeenCalledWith("a1", "d1"));
    await waitFor(() => expect(at.history!.at(-1)).toBe("/read/a1"));
  });

  it("is skipped, back to the inbox", async () => {
    mocks.inboxArticle.mockResolvedValue(held());
    mocks.skipInboxItem.mockResolvedValue(undefined);
    const at = open("/inbox/read/a1");
    fireEvent.click((await screen.findAllByRole("button", { name: "略過" }))[0]!);
    await waitFor(() => expect(mocks.skipInboxItem).toHaveBeenCalledWith("a1"));
    await waitFor(() => expect(at.history!.at(-1)).toBe("/inbox"));
  });

  describe("opened from one list of the inbox", () => {
    beforeEach(() => { mocks.inboxArticle.mockResolvedValue(held()); mocks.skipInboxItem.mockResolvedValue(undefined); });
    afterEach(() => window.history.replaceState(null, ""));

    it("goes back to that list from 收件匣, and after 略過", async () => {
      window.history.replaceState(openedFrom("/inbox/f1?show=all"), "");
      const at = open("/inbox/read/a1");
      expect((await screen.findByRole("link", { name: "回到收件匣" })).getAttribute("href")).toBe("/inbox/f1?show=all");
      fireEvent.click(screen.getAllByRole("button", { name: "略過" })[0]!);
      await waitFor(() => expect(at.history!.at(-1)).toBe("/inbox/f1?show=all"));
    });

    it.each([null, { inboxList: "https://elsewhere.example/" }, { inboxList: "/inboxes" }, { inboxList: 1 }])("goes back to the whole inbox without a list of it (%j)", async (state) => {
      window.history.replaceState(state, "");
      open("/inbox/read/a1");
      expect((await screen.findByRole("link", { name: "回到收件匣" })).getAttribute("href")).toBe("/inbox");
    });
  });

  it("leads to 文件 once it was kept elsewhere, and says when it is gone", async () => {
    mocks.inboxArticle.mockRejectedValueOnce(new ApiError(404, "not_found", { error: "not_found", inDocs: true }));
    const at = open("/inbox/read/a1");
    await waitFor(() => expect(at.history!.at(-1)).toBe("/read/a1"));
    cleanup();
    mocks.inboxArticle.mockRejectedValueOnce(new ApiError(404, "not_found", { error: "not_found" }));
    open("/inbox/read/a2");
    expect(await screen.findByText(/已經不在收件匣了/)).toBeTruthy();
  });

  it("offers a podcast's transcript in the bar, saying there why it is not translated yet", async () => {
    mocks.inboxArticle.mockResolvedValue(held({ audioUrl: "https://x.example/ep.mp3" }));
    open("/inbox/read/a1");
    const button = await screen.findByRole("button", { name: "產生逐字稿" }); // only at the top
    expect(button.closest(".inbox-article-actions.top")).toBeTruthy();
    expect(button.title).toContain("有逐字稿之後才能翻譯");
    expect(screen.queryByText(/有逐字稿之後才能翻譯/)).toBeNull();
  });

  it("keeps a phone's whole screen: its own bar of actions instead of the tab bar", () => {
    expect(shellOf(true, "/inbox/read/a1")).toEqual({ ribbon: true, tabs: false });
    expect(shellOf(true, "/inbox")).toEqual({ ribbon: true, tabs: true });
  });

  describe("翻譯", () => {
    it("translates it, showing how far it has gone, then the Chinese that replaced it", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        mocks.inboxArticle.mockResolvedValue(held());
        open("/inbox/read/a1");
        await screen.findByText("獨角鯨住在北極。");
        expect(screen.getAllByRole("button", { name: "翻譯" })).toHaveLength(1); // only at the top
        mocks.translateArticle.mockResolvedValue({ state: "running", done: 0, total: 3, body: "" });
        mocks.translationProgress.mockResolvedValue({ state: "running", done: 2, total: 3, body: "" });
        fireEvent.click(screen.getByRole("button", { name: "翻譯" }));
        await waitFor(() => expect(mocks.translateArticle).toHaveBeenCalledWith("a1"));
        await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
        expect(screen.getByText(/翻譯中 2\/3/)).toBeTruthy();
        expect(screen.queryByRole("button", { name: "翻譯" })).toBeNull();
        mocks.translationProgress.mockResolvedValue({ state: "idle" });
        mocks.inboxArticle.mockResolvedValue(held({ title: "Narwhal", body: "獨角鯨的中文。", translatedAt: Date.now() }));
        await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
        expect(await screen.findByText("獨角鯨的中文。")).toBeTruthy();
      } finally {
        vi.useRealTimers();
      }
    });

    it("says waiting in line while others are translated", async () => {
      mocks.inboxArticle.mockResolvedValue(held());
      mocks.translationProgress.mockResolvedValue({ state: "queued" });
      open("/inbox/read/a1");
      expect(await screen.findByText(/排隊中/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "翻譯" })).toBeNull();
    });

    it("sends the owner to 設定 when the server finds no key with the request", async () => {
      mocks.inboxArticle.mockResolvedValue(held());
      mocks.translateArticle.mockRejectedValue(new ApiError(409, "no_api_key", { error: "no_api_key" }));
      open("/inbox/read/a1");
      fireEvent.click(await screen.findByRole("button", { name: "翻譯" }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("這台裝置還沒設 key");
      expect(within(alert).getByRole("link", { name: "到設定" }).getAttribute("href")).toBe("/settings/ai");
    });

    it("asks before a long one, with what it may cost", async () => {
      mocks.inboxArticle.mockResolvedValue(held({ body: "word ".repeat(10_000) }));
      mocks.aiSettings.mockResolvedValue({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" });
      vault.keys = { anthropic: "sk-ant-api03-aaaaaaaa0001" };
      const confirm = vi.fn().mockReturnValue(false);
      vi.stubGlobal("confirm", confirm);
      open("/inbox/read/a1");
      fireEvent.click(await screen.findByRole("button", { name: "翻譯" }));
      await waitFor(() => expect(confirm).toHaveBeenCalled());
      expect(confirm.mock.calls[0]![0]).toMatch(/Claude Sonnet 5.5 翻譯大約 US\$/);
      expect(mocks.translateArticle).not.toHaveBeenCalled();
    });

    it("says this device has no key yet before asking about the cost of a long one", async () => {
      mocks.inboxArticle.mockResolvedValue(held({ body: "word ".repeat(10_000) }));
      mocks.aiSettings.mockResolvedValue({ provider: "openai", model: "gpt-6.1-sol", effort: "medium" });
      vault.keys = { anthropic: "sk-ant-api03-aaaaaaaa0001" };
      const confirm = vi.fn().mockReturnValue(true);
      vi.stubGlobal("confirm", confirm);
      open("/inbox/read/a1");
      fireEvent.click(await screen.findByRole("button", { name: "翻譯" }));
      expect((await screen.findByRole("alert")).textContent).toContain("這台裝置還沒設 key");
      expect(confirm).not.toHaveBeenCalled();
      expect(mocks.translateArticle).not.toHaveBeenCalled();
    });

    it("offers no 翻譯 on an HTML article", async () => {
      mocks.inboxArticle.mockResolvedValue(held({ format: "html", body: "<p>新聞</p>" }));
      open("/inbox/read/a1");
      await screen.findAllByRole("button", { name: "略過" });
      expect(screen.queryByRole("button", { name: "翻譯" })).toBeNull();
    });
  });
});
