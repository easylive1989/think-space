import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Route, Router } from "wouter";
import { navigate } from "wouter/use-browser-location";
import { memoryLocation } from "wouter/memory-location";
import type { ArticleRecord } from "@think/shared";

const mocks = vi.hoisted(() => ({
  relations: vi.fn(), update: vi.fn(), lookup: vi.fn(), listFeeds: vi.fn(), listFolders: vi.fn(), listArticles: vi.fn(), getArticle: vi.fn(),
  createArticle: vi.fn(), listHighlights: vi.fn(), translate: vi.fn(), progress: vi.fn(), cancelTranslation: vi.fn(), aiSettings: vi.fn(),
  deleteArticle: vi.fn(), transcribe: vi.fn(), transcription: vi.fn(), cancelTranscription: vi.fn(),
}));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: {
    ...mod.api, articleRelations: mocks.relations, updateArticle: mocks.update, lookup: mocks.lookup, listFeeds: mocks.listFeeds,
    listFolders: mocks.listFolders, listArticles: mocks.listArticles, getArticle: mocks.getArticle, createArticle: mocks.createArticle,
    listHighlights: mocks.listHighlights, translateArticle: mocks.translate, translationProgress: mocks.progress,
    cancelTranslation: mocks.cancelTranslation, aiSettings: mocks.aiSettings,
    deleteArticle: mocks.deleteArticle, transcribeArticle: mocks.transcribe, transcriptionProgress: mocks.transcription, cancelTranscription: mocks.cancelTranscription,
  } };
});
/** this browser's vault */
const vault = vi.hoisted(() => ({ keys: {} as Record<string, string> }));
vi.mock("../src/settings/browser-keys", () => ({
  browserKeys: async () => vault.keys,
  missingKeys: async (owners: string[]) => owners.filter((o) => !vault.keys[o]),
}));
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: true, loading: false, logout: async () => {} }) }));

import { ReaderPage } from "../src/reader/ReaderPage";
import { ApiError } from "../src/api/client";
import { togglePageSide } from "../src/shell/side";

const article = (id: string, title: string, folderId?: string): ArticleRecord =>
  ({ id, title, body: "內文", version: 1, createdAt: 1, updatedAt: 1, ...(folderId ? { folderId } : {}) });
const ok = (id: string) => ({ status: "ok", id, spaceId: "s", spaceName: "本書", kind: "sticky", label: id });

/** the reader at /read/a, with articles a (Alpha) and b (Beta), one folder, and `mentionedBy` mentioning each */
function open(mentionedBy: string[] = [], path = "/read/a", get?: (id: string) => ArticleRecord) {
  stubApi(mentionedBy);
  if (get) mocks.getArticle.mockImplementation(async (id: string) => get(id));
  const at = memoryLocation({ path, record: true });
  render(<Router hook={at.hook} searchHook={at.searchHook}><Route path="/read/:articleId?">{(params) => <ReaderPage params={params} />}</Route></Router>);
  return at;
}
function stubApi(mentionedBy: string[] = []) {
  mocks.listFeeds.mockResolvedValue([]);
  mocks.listFolders.mockResolvedValue([{ id: "f1", name: "讀書", createdAt: 1, updatedAt: 1 }]);
  mocks.listArticles.mockResolvedValue([article("a", "Alpha"), article("b", "Beta")]);
  mocks.getArticle.mockImplementation(async (id: string) => article(id, id === "a" ? "Alpha" : "Beta"));
  mocks.relations.mockResolvedValue({ article: {}, mentions: [], mentionedBy: mentionedBy.map(ok) });
  mocks.lookup.mockResolvedValue([]);
  mocks.listHighlights.mockResolvedValue([]);
  mocks.progress.mockResolvedValue({ state: "idle" });
  mocks.transcription.mockResolvedValue({ state: "idle" });
}
const heading = (name: string) => waitFor(() => expect(screen.getByRole("heading", { level: 1, name })).toBeTruthy());
const choose = (item: string) => {
  fireEvent.click(screen.getByRole("button", { name: "更多動作" }));
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
};

afterEach(() => {
  cleanup();
  localStorage.removeItem("think.reader.lastArticle");
  vi.unstubAllGlobals();
  for (const m of Object.values(mocks)) m.mockReset();
});

describe("ReaderPage", () => {
  it("shows an article in the text size chosen on 設定, with no Aa of its own", async () => {
    localStorage.setItem("think.articleFontSize", "120");
    open();
    await heading("Alpha");
    expect(document.querySelector<HTMLElement>(".reader-main")!.style.getPropertyValue("--article-scale")).toBe("1.2");
    expect(screen.queryByRole("button", { name: "字級" })).toBeNull();
    localStorage.removeItem("think.articleFontSize");
  });

  it("closes 移到資料夾 when another article opens, so it never moves that one", async () => {
    const at = open();
    await heading("Alpha");
    choose("移到資料夾…");
    expect(screen.getByRole("dialog", { name: "移到資料夾" })).toBeTruthy();
    act(() => at.navigate("/read/b"));
    await heading("Beta");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the article now open when a move of the one left answers late", async () => {
    const at = open();
    await heading("Alpha");
    let answer!: (moved: ArticleRecord) => void;
    mocks.update.mockReturnValue(new Promise((r) => { answer = r; }));
    choose("移到資料夾…");
    fireEvent.click(screen.getByRole("option", { name: "讀書" }));
    expect(mocks.update).toHaveBeenCalledWith("a", { folderId: "f1" });
    act(() => at.navigate("/read/b"));
    await heading("Beta");
    await act(async () => { answer(article("a", "Alpha", "f1")); await new Promise((r) => setTimeout(r, 0)); });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Beta");
  });

  it("shows where a moved article is now", async () => {
    open();
    await heading("Alpha");
    await waitFor(() => expect(document.querySelector(".article-path")!.textContent).toBe("未分類"));
    mocks.update.mockResolvedValue(article("a", "Alpha", "f1"));
    localStorage.removeItem("think.reader.recentFolders");
    choose("移到資料夾…");
    fireEvent.click(screen.getByRole("option", { name: "讀書" }));
    await waitFor(() => expect(document.querySelector(".article-path")!.textContent).toBe("讀書"));
  });

  it("opens 被提到 from under the title, as a drawer on a narrower screen; another article starts there again", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(max-width: 1100px)" }));
    const at = open(["x", "y"]);
    await heading("Alpha");
    fireEvent.click(await screen.findByRole("tab", { name: "大綱" }));
    fireEvent.click(await screen.findByRole("button", { name: "被 2 個地方提到" }));
    expect(screen.getByRole("tab", { name: "被提到 2" }).getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector(".reader")!.className).toContain("drawer-side");
    expect(screen.getByRole("button", { name: "被提到、畫線與大綱" }).getAttribute("aria-expanded")).toBe("true");
    // with the article open its bar has the drawers' buttons; there is no second bar
    expect(document.querySelector(".reader-mobile-bar")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "大綱" }));
    act(() => at.navigate("/read/b"));
    await heading("Beta");
    await waitFor(() => expect(screen.getByRole("tab", { selected: true }).textContent).toMatch(/^被提到/));
  });

  it("copies the article's link, saying when it cannot", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    open();
    await heading("Alpha");
    choose("複製連結");
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/read/a`);
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("已複製連結"));
    writeText.mockRejectedValue(new Error("denied"));
    choose("複製連結");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(`無法複製，連結是 ${window.location.origin}/read/a`));
  });

  it("no longer saves a web page by its address: the Chrome extension does", async () => {
    stubApi();
    mocks.listArticles.mockResolvedValue([]);
    const at = memoryLocation({ path: "/read?import" });
    render(<Router hook={at.hook} searchHook={at.searchHook}><Route path="/read/:articleId?">{(params) => <ReaderPage params={params} />}</Route></Router>);
    await screen.findByRole("heading", { name: "文件" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "存網頁文章" })).toBeNull();
  });

  it("goes to a highlight of another article (?at=) once that one is open, not in the one left", async () => {
    stubApi();
    const hb = {
      highlight: { id: "hb", quote: "內文", color: "yellow", doc: { kind: "article", id: "b" }, locator: { kind: "article", start: 0, prefix: "", suffix: "" },
        where: "", version: 1, createdAt: 1, updatedAt: 1 },
      label: "Beta", placements: [],
    };
    mocks.listHighlights.mockImplementation(async (doc: string) => (doc === "b" ? [hb] : []));
    const scrolled = vi.fn();
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrolled;
    // (the browser's address: the reader drops ?at= from it once it was gone to)
    history.replaceState(null, "", "/read/a");
    try {
      render(<Router><Route path="/read/:articleId?">{(params) => <ReaderPage params={params} />}</Route></Router>);
      await heading("Alpha");
      act(() => navigate("/read/b?at=hb"));
      await heading("Beta");
      await waitFor(() => expect(scrolled).toHaveBeenCalled());
      expect(window.location.search).toBe("");
    } finally {
      Element.prototype.scrollIntoView = was;
      history.replaceState(null, "", "/");
    }
  });

  it("opens the article last read on /read, rather than an empty page", async () => {
    const at = open([], "/read/b");
    await heading("Beta");
    act(() => at.navigate("/read"));
    await waitFor(() => expect(at.history.at(-1)).toBe("/read/b"));
    await heading("Beta");
    expect(screen.queryByRole("heading", { name: "閱讀" })).toBeNull();
  });

  it("opens the tree's first article on /read when none was read on this device", async () => {
    const at = open([], "/read");
    await waitFor(() => expect(at.history.at(-1)).toBe("/read/a"));
    await heading("Alpha");
  });

  it("shows the empty page on /read only when there is no article", async () => {
    stubApi();
    mocks.listArticles.mockResolvedValue([]);
    const at = memoryLocation({ path: "/read", record: true });
    render(<Router hook={at.hook} searchHook={at.searchHook}><Route path="/read/:articleId?">{(params) => <ReaderPage params={params} />}</Route></Router>);
    await heading("文件");
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["文件"]);
    expect(document.querySelector(".article-top")).toBeNull();
    expect(at.history).toEqual(["/read"]);
  });

  it("hides its tree from the ribbon on a wide screen, and opens it as a drawer on a narrower one", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(min-width: 1024px)" }));
    open();
    await heading("Alpha");
    const reader = () => document.querySelector(".reader")!.className;
    act(() => { togglePageSide(); });
    expect(reader()).toContain("side-hidden");
    act(() => { togglePageSide(); });
    expect(reader()).not.toContain("side-hidden");
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    act(() => { togglePageSide(); });
    expect(reader()).toContain("drawer-tree");
    expect(screen.getByRole("button", { name: "目錄" }).getAttribute("aria-expanded")).toBe("true");
    act(() => { togglePageSide(); });
    expect(reader()).not.toContain("drawer-tree");
  });

  it("puts the tree back in its column when the window widens past the drawer, without the drawer", async () => {
    let wide = false;
    const listeners = new Set<() => void>();
    vi.stubGlobal("matchMedia", (q: string) => ({
      get matches() { return q === "(min-width: 1024px)" && wide; },
      addEventListener: (_: string, l: () => void) => listeners.add(l),
      removeEventListener: (_: string, l: () => void) => listeners.delete(l),
    }));
    open();
    await heading("Alpha");
    act(() => { togglePageSide(); });
    expect(document.querySelector(".reader")!.className).toContain("drawer-tree");
    act(() => { wide = true; for (const l of listeners) l(); });
    expect(document.querySelector(".reader")!.className).not.toContain("drawer-tree");
    expect(document.querySelector(".reader-backdrop")).toBeNull();
  });

  it("has no inbox in its tree: the inbox is an area of its own", async () => {
    open();
    await heading("Alpha");
    const tree = await screen.findByRole("navigation", { name: "目錄" });
    await waitFor(() => expect(tree.textContent).toContain("Alpha"));
    expect(tree.textContent).not.toContain("收件匣");
    expect(mocks.listFeeds).not.toHaveBeenCalled();
  });

  it("lists the articles again on 重新整理, so a page just clipped shows up", async () => {
    open();
    const tree = await screen.findByRole("navigation", { name: "目錄" });
    await waitFor(() => expect(tree.textContent).toContain("Alpha"));
    expect(tree.textContent).not.toContain("剛剪的");
    mocks.listArticles.mockResolvedValue([article("a", "Alpha"), article("b", "Beta"), article("c", "剛剪的")]);
    fireEvent.click(screen.getByRole("button", { name: "重新整理目錄" }));
    await waitFor(() => expect(tree.textContent).toContain("剛剪的"));
    expect(mocks.listArticles).toHaveBeenCalledTimes(2);
    expect(mocks.listFolders).toHaveBeenCalledTimes(2);
  });

  it("lists the articles again when the tab is looked at again", async () => {
    open();
    const tree = await screen.findByRole("navigation", { name: "目錄" });
    await waitFor(() => expect(tree.textContent).toContain("Alpha"));
    mocks.listArticles.mockResolvedValue([article("a", "Alpha"), article("c", "剛剪的")]);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(tree.textContent).toContain("剛剪的"));
  });

  it("has no 翻譯: only the inbox translates", async () => {
    open();
    await heading("Alpha");
    expect(screen.queryByRole("button", { name: "翻譯" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "更多動作" }));
    expect(screen.queryByRole("menuitem", { name: "翻譯成中文" })).toBeNull();
  });
});

describe("ReaderPage: a podcast episode's transcript", () => {
  const episode = (body = "節目說明"): ArticleRecord => ({ ...article("a", "Alpha"), body, audioUrl: "https://pod.example/ep.mp3" });

  it("offers 產生逐字稿 on an episode without one, and shows how far it has gone until the article comes back with it", async () => {
    let body = "節目說明";
    open([], "/read/a", (id) => (id === "a" ? episode(body) : article(id, "Beta")));
    await heading("Alpha");
    mocks.transcribe.mockResolvedValue({ state: "running", step: "transcribe", done: 1, total: 3 });
    mocks.transcription.mockResolvedValue({ state: "running", step: "transcribe", done: 1, total: 3 });
    fireEvent.click(await screen.findByRole("button", { name: "產生逐字稿" }));
    expect(mocks.transcribe).toHaveBeenCalledWith("a");
    await waitFor(() => expect(screen.getByText("轉文字中 1/3…")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "產生逐字稿" })).toBeNull();
    body = "節目說明\n\n## Transcript\n\n**0:00** · **Dave**：Hello.";
    mocks.transcription.mockResolvedValue({ state: "idle" });
    await waitFor(() => expect(screen.getByText("Hello.", { exact: false })).toBeTruthy(), { timeout: 4000 });
    expect(screen.queryByRole("button", { name: "產生逐字稿" })).toBeNull();
    expect(screen.queryByText("轉文字中", { exact: false })).toBeNull();
  });

  it("says where the Groq key goes when there is none, and lets a failure be tried again", async () => {
    open([], "/read/a", (id) => (id === "a" ? episode() : article(id, "Beta")));
    await heading("Alpha");
    mocks.transcribe.mockRejectedValue(new (await import("../src/api/client")).ApiError(409, "no_groq_key", {}));
    fireEvent.click(await screen.findByRole("button", { name: "產生逐字稿" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Groq API key"));
    cleanup();
    mocks.transcription.mockResolvedValue({ state: "failed", reason: "invalid_key", provider: "groq", message: "Groq API key 無效" });
    open([], "/read/a", (id) => (id === "a" ? episode() : article(id, "Beta")));
    mocks.transcription.mockResolvedValue({ state: "failed", reason: "invalid_key", provider: "groq", message: "Groq API key 無效" });
    await heading("Alpha");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Groq API key 不能用，請到設定檢查。"));
    mocks.transcribe.mockResolvedValue({ state: "queued" });
    mocks.transcription.mockResolvedValue({ state: "queued" });
    fireEvent.click(screen.getByRole("button", { name: "再試一次" }));
    await waitFor(() => expect(screen.getByText("排隊中，等前一集轉完…")).toBeTruthy());
  });

  it("has no 產生逐字稿 on an article that is not an episode, or an episode that has one", async () => {
    open();
    await heading("Alpha");
    expect(screen.queryByRole("button", { name: "產生逐字稿" })).toBeNull();
    expect(mocks.transcription).not.toHaveBeenCalled();
    cleanup();
    open([], "/read/a", (id) => (id === "a" ? episode("## Transcript\n\n**0:00** · hi") : article(id, "Beta")));
    await heading("Alpha");
    expect(screen.queryByRole("button", { name: "產生逐字稿" })).toBeNull();
  });

  it("keeps the article on the page, untouchable, until the next one is read", async () => {
    const at = open();
    await heading("Alpha");
    let answer!: (a: ArticleRecord) => void;
    mocks.getArticle.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    act(() => at.navigate("/read/b"));
    expect(screen.getByRole("heading", { level: 1, name: "Alpha", hidden: true })).toBeTruthy();
    expect(document.querySelector(".reader-main")!.hasAttribute("inert")).toBe(true);
    expect(document.querySelector(".reader")!.classList.contains("no-side")).toBe(false);
    await act(async () => answer(article("b", "Beta")));
    await heading("Beta");
    expect(screen.queryByRole("heading", { level: 1, name: "Alpha", hidden: true })).toBeNull();
    expect(document.querySelector(".reader-main")!.hasAttribute("inert")).toBe(false);
  });

  it("back to the article before the next one came: it is there, and the late answer does not land", async () => {
    const at = open();
    await heading("Alpha");
    let answer!: (a: ArticleRecord) => void;
    mocks.getArticle.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    act(() => at.navigate("/read/b"));
    act(() => at.navigate("/read/a"));
    expect(document.querySelector(".reader-main")!.hasAttribute("inert")).toBe(false);
    await act(async () => answer(article("b", "Beta")));
    expect(screen.getByRole("heading", { level: 1, name: "Alpha" })).toBeTruthy();
  });

  it("the tree is there at once when 文件 is opened again", async () => {
    open();
    await heading("Alpha");
    await screen.findByText("讀書");
    cleanup();
    stubApi();
    mocks.listFolders.mockImplementation(() => new Promise(() => {}));
    const at = memoryLocation({ path: "/read/a" });
    render(<Router hook={at.hook} searchHook={at.searchHook}><Route path="/read/:articleId?">{(params) => <ReaderPage params={params} />}</Route></Router>);
    expect(screen.getByText("讀書")).toBeTruthy();
    await heading("Alpha");
  });

  it("deleting the article read shows the loader, not an empty paper, until the next is there", async () => {
    vi.stubGlobal("confirm", () => true);
    mocks.deleteArticle.mockResolvedValue(undefined);
    const at = open();
    await heading("Alpha");
    mocks.listArticles.mockResolvedValue([article("b", "Beta")]);
    let answer!: (a: ArticleRecord) => void;
    mocks.getArticle.mockImplementation(() => new Promise((r) => { answer = r; }));
    choose("刪除");
    await waitFor(() => expect(at.history.at(-1)).toBe("/read/b"));
    expect(screen.queryByRole("heading", { level: 1, name: "Alpha", hidden: true })).toBeNull();
    expect(document.querySelector(".reader-main .loading")).toBeTruthy();
    await act(async () => answer(article("b", "Beta")));
    await heading("Beta");
  });

  it("文件 opened by the tree it had goes on to another article when that one is gone since", async () => {
    open();
    await heading("Alpha");
    cleanup();
    stubApi();
    mocks.listArticles.mockResolvedValue([article("b", "Beta")]);
    mocks.getArticle.mockImplementation(async (id: string) => {
      if (id === "a") throw new ApiError(404, "not_found", null);
      return article(id, "Beta");
    });
    const at = memoryLocation({ path: "/read", record: true });
    render(<Router hook={at.hook} searchHook={at.searchHook}><Route path="/read/:articleId?">{(params) => <ReaderPage params={params} />}</Route></Router>);
    await heading("Beta");
    expect(at.history.at(-1)).toBe("/read/b");
  });
});
