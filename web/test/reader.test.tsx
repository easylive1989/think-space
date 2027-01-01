import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import type { ArticleListItem, ArticleRecord, FolderRecord, HighlightItem } from "@think/shared";
import { FolderTree, type TreeActions } from "../src/reader/FolderTree";
import { ArticleSidePanel, useArticleRelations } from "../src/reader/ArticleSidePanel";
import { ArticleTop } from "../src/reader/ArticleTop";
import { ArticleView, type ArticleControl } from "../src/reader/ArticleView";
import type { DocHighlights } from "../src/highlights/use-doc-highlights";
import { MoveDialog } from "../src/reader/MoveDialog";
import { ApiError } from "../src/api/client";
import { InboxView } from "../src/reader/InboxView";
import { FeedsDialog } from "../src/reader/FeedsDialog";

const mocks = vi.hoisted(() => ({
  relations: vi.fn(), update: vi.fn(), lookup: vi.fn(),
  listFeeds: vi.fn(), inbox: vi.fn(), keepInboxItem: vi.fn(), readInboxItem: vi.fn(), skipInboxItem: vi.fn(), unskipInboxItem: vi.fn(),
  inboxSources: vi.fn(), listFolders: vi.fn(), subscribeFeed: vi.fn(), inboxArticle: vi.fn(), translateArticle: vi.fn(),
  translationProgress: vi.fn(), cancelTranslation: vi.fn(),
  unsubscribeFeed: vi.fn(), refreshFeeds: vi.fn(), importOpml: vi.fn(), listSpaces: vi.fn(), skipFeed: vi.fn(), placeHighlight: vi.fn(),
  listFeedGroups: vi.fn(), createFeedGroup: vi.fn(), renameFeedGroup: vi.fn(), deleteFeedGroup: vi.fn(), updateFeed: vi.fn(),
}));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: {
    ...mod.api, articleRelations: mocks.relations, updateArticle: mocks.update, lookup: mocks.lookup,
    listFeeds: mocks.listFeeds, inbox: mocks.inbox, keepInboxItem: mocks.keepInboxItem, readInboxItem: mocks.readInboxItem,
    skipInboxItem: mocks.skipInboxItem, unskipInboxItem: mocks.unskipInboxItem, inboxSources: mocks.inboxSources, listFolders: mocks.listFolders,
    subscribeFeed: mocks.subscribeFeed, unsubscribeFeed: mocks.unsubscribeFeed, refreshFeeds: mocks.refreshFeeds, importOpml: mocks.importOpml,
    listSpaces: mocks.listSpaces, skipFeed: mocks.skipFeed, placeHighlight: mocks.placeHighlight,
    listFeedGroups: mocks.listFeedGroups, createFeedGroup: mocks.createFeedGroup, renameFeedGroup: mocks.renameFeedGroup,
    deleteFeedGroup: mocks.deleteFeedGroup, updateFeed: mocks.updateFeed, inboxArticle: mocks.inboxArticle,
    translateArticle: mocks.translateArticle, translationProgress: mocks.translationProgress, cancelTranslation: mocks.cancelTranslation,
  } };
});

const folder = (id: string, name: string, parentId?: string): FolderRecord => ({ id, name, ...(parentId ? { parentId } : {}), createdAt: 1, updatedAt: 1 });
const item = (id: string, title: string, folderId?: string, sourceUrl?: string): ArticleListItem =>
  ({ id, title, ...(folderId ? { folderId } : {}), ...(sourceUrl ? { sourceUrl } : {}), version: 1, createdAt: 1, updatedAt: 1 });
const actions = (): TreeActions => ({
  openArticle: vi.fn(), newNote: vi.fn(), newFolder: vi.fn(), renameFolder: vi.fn(), styleFolder: vi.fn(), deleteFolder: vi.fn(), deleteArticle: vi.fn(), move: vi.fn(), orderFolders: vi.fn(), upload: vi.fn(),
});

// ProseMirror measures text on focus; jsdom has no layout
const noRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
Range.prototype.getClientRects ??= noRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
(Text.prototype as unknown as Element).getClientRects ??= noRects;

beforeEach(() => {
  mocks.listFeedGroups.mockResolvedValue([]);
  mocks.inboxSources.mockResolvedValue([]);
  mocks.listFolders.mockResolvedValue([]);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); for (const m of Object.values(mocks)) m.mockReset(); });

/** an article's highlights, as the reading area hands them to it */
const docHighlights = (items: HighlightItem[] = []): DocHighlights => ({
  items, notice: null, dismiss: vi.fn(), say: vi.fn(), create: vi.fn(), add: vi.fn(), recolor: vi.fn(), remove: vi.fn(), refresh: vi.fn(),
});

describe("FolderTree", () => {
  const folders = [folder("f1", "讀書"), folder("f2", "心理學", "f1")];
  const articles = [item("a1", "快思慢想", "f2"), item("a2", "隨手記")];

  it("shows 未分類 and open folders with their articles, and opens an article", () => {
    const a = actions();
    render(<FolderTree folders={folders} articles={articles} onReload={async () => {}} expanded={new Set(["", "f1"])} onToggle={() => {}}
      renamingId={null} onRenamed={() => {}} actions={a} activeId="a2" />);
    expect(screen.getByText("未分類")).toBeTruthy();
    expect(screen.getByText("心理學")).toBeTruthy();
    // f2 is closed, so its article is not listed
    expect(screen.queryByText("快思慢想")).toBeNull();
    fireEvent.click(screen.getByText("隨手記"));
    expect(a.openArticle).toHaveBeenCalledWith("a2");
    expect(screen.getByText("隨手記").closest(".tree-row")!.className).toContain("active");
  });

  it("is one Tab stop, the open article, and the arrows, Enter and → ← move through it (2026-12-10, the UI review)", () => {
    const a = actions();
    const toggled: string[] = [];
    render(<FolderTree folders={folders} articles={articles} onReload={async () => {}} expanded={new Set(["", "f1"])} onToggle={(id) => toggled.push(id)}
      renamingId={null} onRenamed={() => {}} actions={a} activeId="a2" />);
    const items = screen.getAllByRole("treeitem");
    // 未分類, 隨手記, 讀書, 心理學: only the open article is in the Tab order
    expect(items.filter((i) => i.tabIndex === 0).map((i) => i.textContent)).toEqual([expect.stringContaining("隨手記")]);
    const row = (name: string) => screen.getByText(name).closest<HTMLElement>('[role="treeitem"]')!;
    row("隨手記").focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(row("讀書"));
    expect(row("讀書").tabIndex).toBe(0);
    expect(row("隨手記").tabIndex).toBe(-1);
    // → on an open folder goes into it; on a closed one opens it
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(row("心理學"));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(toggled).toEqual(["f2"]);
    // ← on a closed folder goes up to the one it is in
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(row("讀書"));
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(document.activeElement).toBe(row("未分類"));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(a.openArticle).toHaveBeenCalledWith("a2");
    // a long name is cut off on screen; the whole of it is its tooltip
    expect(screen.getByText("隨手記").getAttribute("title")).toBe("隨手記");
  });

  it("offers the folder actions in its menu", () => {
    const a = actions();
    render(<FolderTree folders={folders} articles={articles} onReload={async () => {}} expanded={new Set()} onToggle={() => {}}
      renamingId={null} onRenamed={() => {}} actions={a} />);
    fireEvent.click(screen.getByRole("button", { name: "讀書 的選單" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "新筆記" }));
    expect(a.newNote).toHaveBeenCalledWith("f1");
    fireEvent.click(screen.getByRole("button", { name: "讀書 的選單" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "改名" }));
    const input = screen.getByRole("textbox", { name: "資料夾名稱" });
    fireEvent.change(input, { target: { value: "閱讀" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(a.renameFolder).toHaveBeenCalledWith("f1", "閱讀");
  });

  it("colours a folder's icon from its menu, the one it has checked, and takes it off with 無", () => {
    const a = actions();
    const colored = [{ ...folder("f1", "讀書"), color: "blue" as const }, folder("f2", "心理學", "f1")];
    render(<FolderTree folders={colored} articles={[]} onReload={async () => {}} expanded={new Set(["f1"])} onToggle={() => {}}
      renamingId={null} onRenamed={() => {}} actions={a} />);
    const iconOf = (name: string) => screen.getByText(name).closest(".tree-row")!.querySelector(".tree-icon")!;
    expect(iconOf("讀書").getAttribute("data-color")).toBe("blue");
    // its own: the folder in it keeps the usual icon
    expect(iconOf("心理學").hasAttribute("data-color")).toBe(false);
    const open = (name: string) => {
      fireEvent.click(screen.getByRole("button", { name: `${name} 的選單` }));
      fireEvent.click(screen.getByRole("menuitem", { name: "外觀…" }));
      return within(screen.getByRole("dialog", { name: "資料夾外觀" }));
    };
    let colors = within(open("讀書").getByRole("radiogroup", { name: "顏色" }));
    expect(colors.getAllByRole("radio").map((r) => r.getAttribute("aria-label"))).toEqual(["無", "紅", "橘", "黃", "綠", "藍", "紫", "粉紅"]);
    expect(colors.getByRole("radio", { checked: true }).getAttribute("aria-label")).toBe("藍");
    // one Tab stop, the one it has; the arrows move between them
    expect(colors.getAllByRole("radio").filter((r) => r.tabIndex === 0).map((r) => r.getAttribute("aria-label"))).toEqual(["藍"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("藍");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("紫");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("綠");
    // the one it has already: nothing to change
    fireEvent.click(colors.getByRole("radio", { name: "藍" }));
    expect(a.styleFolder).not.toHaveBeenCalled();
    fireEvent.click(colors.getByRole("radio", { name: "無" }));
    expect(a.styleFolder).toHaveBeenLastCalledWith("f1", { color: null });
    // the dialog stays for the icon too, showing what was picked; 完成 closes it
    expect(within(screen.getByRole("dialog", { name: "資料夾外觀" })).getByRole("radio", { checked: true, name: "無" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    open("心理學");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(within(open("心理學").getByRole("radiogroup", { name: "顏色" })).getByRole("radio", { name: "粉紅" }));
    expect(a.styleFolder).toHaveBeenLastCalledWith("f2", { color: "pink" });
  });

  it("gives a folder an icon of its own from 外觀…, in its colour, and the usual folder back", () => {
    const a = actions();
    const look = [{ ...folder("f1", "讀書"), color: "green" as const, icon: "book" as const }, folder("f2", "心理學", "f1")];
    render(<FolderTree folders={look} articles={[]} onReload={async () => {}} expanded={new Set(["f1"])} onToggle={() => {}}
      renamingId={null} onRenamed={() => {}} actions={a} />);
    const iconOf = (name: string) => screen.getByText(name).closest(".tree-row")!.querySelector(".tree-icon")!;
    expect(iconOf("讀書").getAttribute("data-icon")).toBe("book");
    expect(iconOf("讀書").getAttribute("data-color")).toBe("green");
    expect(iconOf("讀書").querySelector("svg")).not.toBeNull();
    expect(iconOf("心理學").hasAttribute("data-icon")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "讀書 的選單" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "外觀…" }));
    const icons = within(within(screen.getByRole("dialog", { name: "資料夾外觀" })).getByRole("radiogroup", { name: "圖示" }));
    expect(icons.getAllByRole("radio").map((r) => r.getAttribute("aria-label"))).toEqual(
      ["資料夾", "書", "筆記", "程式碼", "燈泡", "星星", "旗子", "標籤", "地球", "音樂", "影片", "圖片", "工作", "學習", "愛心", "封存"]);
    expect(icons.getByRole("radio", { checked: true }).getAttribute("aria-label")).toBe("書");
    // each drawn in the folder's colour
    expect(icons.getAllByRole("radio").every((r) => r.getAttribute("data-color") === "green" && r.querySelector("svg"))).toBe(true);
    fireEvent.click(icons.getByRole("radio", { name: "資料夾" }));
    expect(a.styleFolder).toHaveBeenLastCalledWith("f1", { icon: null });
    fireEvent.click(screen.getByRole("button", { name: "心理學 的選單" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "外觀…" }));
    fireEvent.click(screen.getByRole("radio", { name: "程式碼" }));
    expect(a.styleFolder).toHaveBeenLastCalledWith("f2", { icon: "code" });
  });

  it("moves what is dropped on a folder, but never a folder into its own child", () => {
    const a = actions();
    render(<FolderTree folders={folders} articles={articles} onReload={async () => {}} expanded={new Set(["", "f1"])} onToggle={() => {}}
      renamingId={null} onRenamed={() => {}} actions={a} />);
    const drop = (text: string, payload: unknown) => {
      const data = { types: ["application/x-think-tree"], getData: () => JSON.stringify(payload) };
      fireEvent.drop(screen.getByText(text).closest(".tree-row")!, { dataTransfer: data });
    };
    drop("心理學", { type: "article", id: "a2" });
    expect(a.move).toHaveBeenCalledWith({ type: "article", id: "a2" }, "f2");
    drop("心理學", { type: "folder", id: "f1" });
    expect(a.move).toHaveBeenCalledTimes(1);
    drop("未分類", { type: "folder", id: "f2" });
    expect(a.move).toHaveBeenLastCalledWith({ type: "folder", id: "f2" }, null);
  });

  it("adds a note, a folder or a saved web page from one 新增 menu", () => {
    const a = actions();
    render(<FolderTree folders={folders} articles={articles} onReload={async () => {}} expanded={new Set()} onToggle={() => {}}
      renamingId={null} onRenamed={() => {}} actions={a} />);
    const add = screen.getByRole("button", { name: "新增" });
    expect(add.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(add);
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["筆記", "資料夾", "上傳 PDF 或 HTML…"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "資料夾" }));
    expect(a.newFolder).toHaveBeenCalledWith(null);
    fireEvent.click(add);
    fireEvent.click(screen.getByRole("menuitem", { name: "筆記" }));
    expect(a.newNote).toHaveBeenCalledWith(null);
    // Escape closes it without doing anything
    fireEvent.click(add);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("keeps a press inside a row's menu from opening the row", () => {
    const a = actions();
    render(<FolderTree folders={folders} articles={articles} onReload={async () => {}} expanded={new Set([""])} onToggle={() => {}}
      renamingId={null} onRenamed={() => {}} actions={a} />);
    fireEvent.click(screen.getByRole("button", { name: "隨手記 的選單" }));
    // the list's padding, between its items
    fireEvent.click(screen.getByRole("menu"));
    expect(a.openArticle).not.toHaveBeenCalled();
  });

  it("draws folders, notes and web articles with line icons, not emoji", () => {
    const withPage = [...articles, item("a3", "雙系統理論", undefined, "https://a.test/x")];
    render(<FolderTree folders={folders} articles={withPage} onReload={async () => {}} expanded={new Set(["", "f1", "f2"])} onToggle={() => {}}
      renamingId={null} onRenamed={() => {}} actions={actions()} />);
    const tree = screen.getByRole("navigation", { name: "目錄" });
    expect(tree.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
    const kind = (text: string) => screen.getByText(text).closest(".tree-row")!.querySelector(".tree-icon")!;
    expect(kind("隨手記").getAttribute("data-kind")).toBe("note");
    expect(kind("雙系統理論").getAttribute("data-kind")).toBe("web");
    expect(kind("心理學").getAttribute("data-kind")).toBe("folder");
    for (const icon of tree.querySelectorAll(".tree-icon")) expect(icon.querySelector("svg")).toBeTruthy();
  });
});

describe("ArticleSidePanel", () => {
  const noHighlights = { highlights: [], lost: new Set<string>(), onHighlight: () => {} };
  const rel = {
    article: { status: "ok", id: "a1", kind: "article", label: "A", folderPath: "" },
    mentions: [{ status: "ok", id: "s1", spaceId: "s1", spaceName: "書", kind: "space", label: "書" }],
    mentionedBy: [{ status: "ok", id: "a2", kind: "article", label: "另一篇", folderPath: "讀書" }, { status: "deleted", id: "p" }],
  } as const;

  it("shows backlinks, outgoing links and the outline, each tab with how many", () => {
    const onOpen = vi.fn(); const onHeading = vi.fn(); const onTab = vi.fn();
    const { rerender } = render(<ArticleSidePanel rel={rel as never} body={"# 一\n## 二"} tab="backlinks" onTab={onTab} onOpen={onOpen} onHeading={onHeading} {...noHighlights} />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["被提到 2", "提到 1", "畫線 0", "大綱"]);
    expect(screen.getByText("文章 · 讀書")).toBeTruthy();
    expect(screen.getByText("已刪除的內容")).toBeTruthy();
    fireEvent.click(screen.getByText("另一篇"));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "a2" }));
    fireEvent.click(screen.getByRole("tab", { name: /^提到/ }));
    expect(onTab).toHaveBeenCalledWith("links");
    rerender(<ArticleSidePanel rel={rel as never} body={"# 一\n## 二"} tab="links" onTab={onTab} onOpen={onOpen} onHeading={onHeading} {...noHighlights} />);
    expect(screen.getByText("書")).toBeTruthy();
    expect(screen.getByRole("tab", { name: /^提到/ }).getAttribute("aria-selected")).toBe("true");
    rerender(<ArticleSidePanel rel={rel as never} body={"# 一\n## 二"} tab="outline" onTab={onTab} onOpen={onOpen} onHeading={onHeading} {...noHighlights} />);
    fireEvent.click(screen.getByText("二"));
    expect(onHeading).toHaveBeenCalledWith(1);
  });

  it("names the tabs without counts until the links are read", () => {
    render(<ArticleSidePanel rel={null} body="" tab="backlinks" onTab={() => {}} onOpen={() => {}} onHeading={() => {}}
      highlights={null} lost={new Set()} onHighlight={() => {}} />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["被提到", "提到", "畫線", "大綱"]);
    expect(screen.getByText("載入中…")).toBeTruthy();
  });
});

describe("useArticleRelations", () => {
  function Probe({ id, refreshKey }: { id?: string; refreshKey: number }) {
    const rel = useArticleRelations(id, refreshKey);
    return <p>{rel === null ? "none" : rel === "error" ? "error" : rel.mentionedBy.map((s) => s.id).join(",")}</p>;
  }
  const answer = (...ids: string[]) => ({ article: {}, mentions: [], mentionedBy: ids.map((id) => ({ status: "ok", id })) });

  it("reads an article's links again after each save, and never shows another article's", async () => {
    mocks.relations.mockResolvedValueOnce(answer("x"));
    const { rerender } = render(<Probe id="a1" refreshKey={0} />);
    await waitFor(() => expect(screen.getByText("x")).toBeTruthy());
    mocks.relations.mockResolvedValueOnce(answer("x", "y"));
    rerender(<Probe id="a1" refreshKey={1} />);
    await waitFor(() => expect(screen.getByText("x,y")).toBeTruthy());
    // another article: nothing until its own answer, and a late answer for the first is dropped
    let late!: (r: unknown) => void;
    mocks.relations.mockReturnValueOnce(new Promise((r) => { late = r; }));
    rerender(<Probe id="a1" refreshKey={2} />);
    mocks.relations.mockResolvedValueOnce(answer("z"));
    rerender(<Probe id="a2" refreshKey={2} />);
    expect(screen.getByText("none")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("z")).toBeTruthy());
    late(answer("old"));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByText("z")).toBeTruthy();
    expect(mocks.relations).toHaveBeenLastCalledWith("a2");
    mocks.relations.mockRejectedValueOnce(new Error("down"));
    rerender(<Probe id="a3" refreshKey={2} />);
    await waitFor(() => expect(screen.getByText("error")).toBeTruthy());
    rerender(<Probe refreshKey={2} />);
    expect(screen.getByText("none")).toBeTruthy();
  });
});

describe("ArticleTop", () => {
  it("shows the folders it is in, and offers 編輯, with moving, the link and deleting under ⋯", () => {
    const h = { onEdit: vi.fn(), onMove: vi.fn(), onPlace: vi.fn(), onSource: vi.fn(), onCopyLink: vi.fn(), onDelete: vi.fn() };
    render(<ArticleTop path={["讀書筆記", "心理學"]} {...h} />);
    expect(screen.getByText("讀書筆記 › 心理學")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "編輯" }));
    expect(h.onEdit).toHaveBeenCalledTimes(1);
    // 刪除 is not next to 編輯 any more
    expect(screen.queryByRole("button", { name: "刪除" })).toBeNull();
    const more = () => fireEvent.click(screen.getByRole("button", { name: "更多動作" }));
    more();
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["移到資料夾…", "插入白板…", "來源網址…", "複製連結", "刪除"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "移到資料夾…" }));
    more();
    fireEvent.click(screen.getByRole("menuitem", { name: "來源網址…" }));
    more();
    fireEvent.click(screen.getByRole("menuitem", { name: "複製連結" }));
    more();
    fireEvent.click(screen.getByRole("menuitem", { name: "刪除" }));
    expect([h.onMove, h.onSource, h.onCopyLink, h.onDelete].map((f) => f.mock.calls.length)).toEqual([1, 1, 1, 1]);
  });

  it("opens the tree and the side column (shown by the CSS where they are not beside the article), saying whether they are open", () => {
    const h = { onEdit: vi.fn(), onMove: vi.fn(), onPlace: vi.fn(), onSource: vi.fn(), onCopyLink: vi.fn(), onDelete: vi.fn(), onTree: vi.fn(), onSide: vi.fn() };
    render(<ArticleTop path={["讀書筆記"]} {...h} treeOpen={false} sideOpen />);
    const tree = screen.getByRole("button", { name: "目錄" });
    expect(tree.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(tree);
    const side = screen.getByRole("button", { name: "被提到、畫線與大綱" });
    expect(side.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(side);
    expect([h.onTree, h.onSide].map((f) => f.mock.calls.length)).toEqual([1, 1]);
  });

  it("is one bar on a phone: 編輯 goes under ⋯, first", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(max-width: 760px)" }));
    const h = { onEdit: vi.fn(), onMove: vi.fn(), onPlace: vi.fn(), onSource: vi.fn(), onCopyLink: vi.fn(), onDelete: vi.fn() };
    render(<ArticleTop path={[]} {...h} />);
    expect(screen.queryByRole("button", { name: "編輯" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "更多動作" }));
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["編輯", "移到資料夾…", "插入白板…", "來源網址…", "複製連結", "刪除"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "編輯" }));
    expect(h.onEdit).toHaveBeenCalledTimes(1);
  });

  it("has nothing about who can see it: everything is the owner's", () => {
    const h = { onEdit: vi.fn(), onMove: vi.fn(), onPlace: vi.fn(), onSource: vi.fn(), onCopyLink: vi.fn(), onDelete: vi.fn() };
    render(<ArticleTop path={[]} {...h} />);
    expect(screen.queryByRole("button", { name: /隱藏|公開/ })).toBeNull();
  });

  it("offers no 翻譯 at all: 文件 has no translation, only the inbox translates", () => {
    const h = { onEdit: vi.fn(), onMove: vi.fn(), onPlace: vi.fn(), onSource: vi.fn(), onCopyLink: vi.fn(), onDelete: vi.fn() };
    render(<ArticleTop path={[]} {...h} />);
    expect(screen.queryByRole("button", { name: "翻譯" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "更多動作" }));
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).not.toContain("翻譯成中文");
  });

  it("says 未分類 for an article in no folder", () => {
    render(<ArticleTop path={[]} onEdit={() => {}} onMove={() => {}} onPlace={() => {}} onSource={() => {}} onCopyLink={() => {}} onDelete={() => {}} />);
    expect(screen.getByText("未分類")).toBeTruthy();
  });

  it("says nothing about where it is until the folders are known", () => {
    render(<ArticleTop path={null} onEdit={() => {}} onMove={() => {}} onPlace={() => {}} onSource={() => {}} onCopyLink={() => {}} onDelete={() => {}} />);
    expect(document.querySelector(".article-path")!.textContent).toBe("");
  });

  it("works its ⋯ menu from the keyboard, handing focus back to the button", () => {
    const onCopyLink = vi.fn();
    render(<ArticleTop path={[]} onEdit={() => {}} onMove={() => {}} onPlace={() => {}} onSource={() => {}} onCopyLink={onCopyLink} onDelete={() => {}} />);
    const more = screen.getByRole("button", { name: "更多動作" });
    const focused = () => document.activeElement?.textContent;
    fireEvent.click(more);
    expect(screen.getByRole("menu", { name: "更多動作" })).toBeTruthy();
    expect(focused()).toBe("移到資料夾…");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(focused()).toBe("插入白板…");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(focused()).toBe("刪除");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(more);
    // Escape with the focus elsewhere (a click does not focus a button in Safari)
    fireEvent.click(more);
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    // Tab leaves it closed
    fireEvent.click(more);
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(screen.queryByRole("menu")).toBeNull();
    // after an action the focus is back on ⋯ (here the menu item is gone)
    fireEvent.click(more);
    fireEvent.click(screen.getByRole("menuitem", { name: "複製連結" }));
    expect(onCopyLink).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(more);
  });
});

describe("MoveDialog", () => {
  const folders = [folder("f1", "讀書"), folder("f2", "心理學", "f1")];
  const names = () => screen.getAllByRole("option").map((o) => o.textContent);
  const search = (text: string) => fireEvent.change(screen.getByRole("combobox", { name: "移到" }), { target: { value: text } });
  const key = (k: string) => fireEvent.keyDown(screen.getByRole("combobox", { name: "移到" }), { key: k });
  beforeEach(() => localStorage.removeItem("think.reader.recentFolders"));

  it("lists every place by its path, says where it is now, and moves on a press", () => {
    const onMove = vi.fn();
    render(<MoveDialog moving={{ type: "article", id: "a1" }} title="快思慢想" folders={folders} folderId="f2" onMove={onMove} onClose={() => {}} />);
    expect(screen.getByRole("dialog", { name: "移到資料夾" })).toBeTruthy();
    expect(screen.getByText("「快思慢想」目前在 讀書 › 心理學")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "移到" }));
    expect(names()).toEqual(["未分類", "讀書", "讀書 › 心理學目前位置"]);
    // where it already is: nothing to do
    const here = screen.getByRole("option", { name: "讀書 › 心理學（目前位置）" });
    expect(here.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(here);
    expect(onMove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("option", { name: "未分類" }));
    expect(onMove).toHaveBeenCalledWith(null);
    fireEvent.click(screen.getByRole("option", { name: "讀書" }));
    expect(onMove).toHaveBeenLastCalledWith("f1");
  });

  it("finds folders by any part of their path, marks the words, and says when none fits", () => {
    const more = [...folders, folder("f3", "工作"), folder("f4", "ＵＩ 設計", "f3")];
    render(<MoveDialog moving={{ type: "article", id: "a1" }} title="x" folders={more} folderId="f3" onMove={() => {}} onClose={() => {}} />);
    search("讀書 心理");
    expect(names()).toEqual(["讀書 › 心理學"]);
    expect([...document.querySelectorAll(".move-option mark")].map((m) => m.textContent)).toEqual(["讀書", "心理"]);
    search("ui");
    expect(names()).toEqual(["工作 › ＵＩ 設計"]);
    search("未分");
    expect(names()).toEqual(["未分類"]);
    search("沒有這個");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByText("找不到符合「沒有這個」的資料夾")).toBeTruthy();
  });

  it("moves with the keys: ↑↓ skip where it is now, Enter moves, Escape clears the search before it closes", () => {
    const onMove = vi.fn();
    const onClose = vi.fn();
    render(<MoveDialog moving={{ type: "article", id: "a1" }} title="x" folders={folders} folderId="f1" onMove={onMove} onClose={onClose} />);
    const selected = () => screen.getAllByRole("option").find((o) => o.getAttribute("aria-selected") === "true")?.textContent;
    expect(selected()).toBe("未分類");
    key("ArrowDown");
    expect(selected()).toBe("讀書 › 心理學");
    expect(screen.getByRole("combobox").getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { name: "讀書 › 心理學" }).id);
    key("ArrowUp");
    expect(selected()).toBe("未分類");
    search("心理");
    expect(selected()).toBe("讀書 › 心理學");
    key("Escape");
    expect((screen.getByRole("combobox") as HTMLInputElement).value).toBe("");
    expect(onClose).not.toHaveBeenCalled();
    search("心理");
    key("Enter");
    expect(onMove).toHaveBeenCalledWith("f2");
  });

  it("offers the folders moved into last on top, on this device", () => {
    const onMove = vi.fn();
    const { unmount } = render(<MoveDialog moving={{ type: "article", id: "a1" }} title="x" folders={folders} folderId="f1" onMove={onMove} onClose={() => {}} />);
    expect(screen.queryByRole("group")).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "讀書 › 心理學" }));
    unmount();
    render(<MoveDialog moving={{ type: "article", id: "a2" }} title="y" folders={folders} onMove={onMove} onClose={() => {}} />);
    const recent = screen.getByRole("group", { name: "最近移過去的" });
    expect(within(recent).getAllByRole("option").map((o) => o.textContent)).toEqual(["讀書 › 心理學"]);
    expect(within(screen.getByRole("group", { name: "所有資料夾" })).getAllByRole("option")).toHaveLength(3);
    // not while searching
    search("讀");
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("moves a folder to the top or into another folder, never into itself or below", () => {
    const onMove = vi.fn();
    const more = [...folders, folder("f3", "工作")];
    render(<MoveDialog moving={{ type: "folder", id: "f1" }} title="讀書" folders={more} onMove={onMove} onClose={() => {}} />);
    expect(screen.getByText("「讀書」目前在 最上層")).toBeTruthy();
    expect(names()).toEqual(["最上層目前位置", "工作"]);
    fireEvent.click(screen.getByRole("option", { name: "工作" }));
    expect(onMove).toHaveBeenCalledWith("f3");
  });

  it("hands the focus back to what opened it", () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return <>
        <button onClick={() => setOpen(true)}>打開</button>
        {open && <MoveDialog moving={{ type: "article", id: "a1" }} title="快思慢想" folders={folders} onMove={() => {}} onClose={() => setOpen(false)} />}
      </>;
    }
    render(<Host />);
    const opener = screen.getByRole("button", { name: "打開" });
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "移到" }));
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(document.activeElement).toBe(opener);
  });

  it("closes on 取消 or a press outside", () => {
    const onClose = vi.fn();
    const { unmount } = render(<MoveDialog moving={{ type: "article", id: "a1" }} title="快思慢想" folders={folders} onMove={() => {}} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    unmount();
    render(<MoveDialog moving={{ type: "article", id: "a1" }} title="快思慢想" folders={folders} onMove={() => {}} onClose={onClose} />);
    fireEvent.click(screen.getByRole("dialog"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("ArticleView", () => {
  const article: ArticleRecord = { id: "a1", title: "筆記", body: "看 [[s1|舊名]] 的 **重點**", version: 1, createdAt: 1, updatedAt: 1, sourceUrl: "https://a.test/x" };

  it("renders the body with current mention names and opens a mention", async () => {
    mocks.lookup.mockResolvedValue([{ status: "ok", id: "s1", spaceId: "s1", spaceName: "新名", kind: "space", label: "新名" }]);
    const onMention = vi.fn();
    render(<ArticleView article={article} highlights={docHighlights()} onMention={onMention} onShowBacklinks={() => {}} />);
    expect(screen.getByRole("heading", { name: "筆記" })).toBeTruthy();
    expect(screen.getByText("重點").tagName).toBe("STRONG");
    await waitFor(() => expect(screen.getByText("新名")).toBeTruthy());
    fireEvent.click(screen.getByText("新名"));
    expect(onMention).toHaveBeenCalledWith("s1");
  });

  it("says under the title what it is, when it changed and how many places mention it", () => {
    mocks.lookup.mockResolvedValue([]);
    const onShowBacklinks = vi.fn();
    const { rerender } = render(<ArticleView article={{ ...article, sourceUrl: "https://www.a.test/x" }} mentionedBy={3} highlights={docHighlights()}
      onMention={() => {}} onShowBacklinks={onShowBacklinks} />);
    const meta = document.querySelector(".article-meta")!;
    expect(meta.textContent).toContain("網頁文章");
    expect(meta.textContent).toContain("更新於");
    // the site's name is the way to the original
    const site = screen.getByRole("link", { name: /a\.test/ });
    expect(site.getAttribute("href")).toBe("https://www.a.test/x");
    expect(site.getAttribute("target")).toBe("_blank");
    expect(screen.queryByRole("link", { name: "原文" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "被 3 個地方提到" }));
    expect(onShowBacklinks).toHaveBeenCalledTimes(1);
    const note = { ...article, sourceUrl: undefined };
    rerender(<ArticleView article={note} mentionedBy={0} highlights={docHighlights()} onMention={() => {}} onShowBacklinks={onShowBacklinks} />);
    expect(meta.textContent).toMatch(/^筆記/);
    // nothing to open
    expect(meta.textContent).toContain("還沒被提到");
    expect(meta.querySelector("button")).toBeNull();
    // not known yet: nothing said
    rerender(<ArticleView article={note} highlights={docHighlights()} onMention={() => {}} onShowBacklinks={onShowBacklinks} />);
    expect(meta.textContent).not.toContain("提到");
  });
});

describe("highlights in an article", () => {
  const article: ArticleRecord = { id: "a1", title: "快思慢想", body: "前面的話。\n\n系統一很快，系統二很慢。", version: 1, createdAt: 1, updatedAt: 1 };
  const space = (id: string, name: string) => ({ id, name, revision: 1, createdAt: 1, updatedAt: 1 });
  const select = (node: Node, from: number, to: number) => {
    const range = document.createRange();
    range.setStart(node, from);
    range.setEnd(node, to);
    act(() => {
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    });
  };
  const drawnItem = (id: string, quote: string, start: number, prefix: string, suffix: string): HighlightItem => ({
    highlight: { id, quote, color: "blue", doc: { kind: "article", id: "a1" }, locator: { kind: "article", start, prefix, suffix }, where: "", version: 1, createdAt: 1, updatedAt: 1 },
    label: "快思慢想", doc: { kind: "article", id: "a1", title: "快思慢想" }, placements: [],
  });

  it("highlights selected text in a colour, where it is in the article", async () => {
    mocks.lookup.mockResolvedValue([]);
    const highlights = docHighlights();
    render(<ArticleView article={article} highlights={highlights} onMention={() => {}} onShowBacklinks={() => {}} />);
    expect(screen.queryByRole("toolbar")).toBeNull();
    select(screen.getByText("系統一很快，系統二很慢。").firstChild!, 6, 9);
    const menu = await screen.findByRole("toolbar", { name: "畫線" });
    fireEvent.click(within(menu).getByRole("button", { name: "綠" }));
    expect(highlights.add).toHaveBeenCalledWith({
      quote: "系統二", color: "green", doc: { kind: "article", id: "a1" },
      locator: { kind: "article", start: 11, prefix: "前面的話。系統一很快，", suffix: "很慢。" },
    });
    // the words are highlighted: the selection and its menu go
    expect(window.getSelection()!.isCollapsed).toBe(true);
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("takes the words as selected now when the page was drawn again since, and else says to select them again", async () => {
    mocks.lookup.mockResolvedValue([]);
    const highlights = docHighlights();
    render(<ArticleView article={article} highlights={highlights} onMention={() => {}} onShowBacklinks={() => {}} />);
    const paragraph = screen.getByText("系統一很快，系統二很慢。");
    select(paragraph.firstChild!, 6, 9);
    const menu = await screen.findByRole("toolbar", { name: "畫線" });
    // (its words drawn again, as when a mention in it is looked up: the selection kept is of words no longer there)
    const redraw = () => { paragraph.replaceChildren(document.createTextNode("系統一很快，系統二很慢。")); };
    redraw();
    const range = document.createRange();
    range.setStart(paragraph.firstChild!, 6);
    range.setEnd(paragraph.firstChild!, 9);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.click(within(menu).getByRole("button", { name: "綠" }));
    expect(highlights.add).toHaveBeenCalledWith(expect.objectContaining({ quote: "系統二", locator: expect.objectContaining({ start: 11 }) }));
    // and with nothing selected any more, nothing is made: it says so
    select(paragraph.firstChild!, 6, 9);
    const again = await screen.findByRole("toolbar", { name: "畫線" });
    redraw();
    window.getSelection()!.removeAllRanges();
    fireEvent.click(within(again).getByRole("button", { name: "藍" }));
    expect(highlights.add).toHaveBeenCalledTimes(1);
    expect(highlights.say).toHaveBeenCalledWith("沒有畫上：選取的字已經不在畫面上了，請再選一次。");
    // nor sent to a space
    select(paragraph.firstChild!, 6, 9);
    const third = await screen.findByRole("toolbar", { name: "畫線" });
    redraw();
    window.getSelection()!.removeAllRanges();
    fireEvent.click(within(third).getByRole("button", { name: "送到…" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(highlights.say).toHaveBeenCalledTimes(2);
  });

  it("sends selected text to a space, made a highlight as it is sent", async () => {
    mocks.lookup.mockResolvedValue([]);
    mocks.listSpaces.mockResolvedValue([space("s1", "認知")]);
    const highlights = docHighlights();
    const made = drawnItem("h1", "系統一很快", 5, "前面的話。", "，系統二很慢。");
    vi.mocked(highlights.create).mockResolvedValue(made);
    const onQuoted = vi.fn();
    render(<ArticleView article={article} highlights={highlights} onMention={() => {}} onShowBacklinks={() => {}} onQuoted={onQuoted} />);
    select(screen.getByText("系統一很快，系統二很慢。").firstChild!, 0, 5);
    fireEvent.click(within(await screen.findByRole("toolbar", { name: "畫線" })).getByRole("button", { name: "送到…" }));
    const dialog = await screen.findByRole("dialog", { name: "送到" });
    expect(dialog.textContent).toContain("系統一很快");
    await within(dialog).findByRole("option", { name: "認知" });
    fireEvent.click(within(dialog).getByRole("button", { name: "送出" }));
    await within(dialog).findByRole("status");
    expect(highlights.create).toHaveBeenCalledWith(expect.objectContaining({ quote: "系統一很快", color: "yellow", locator: expect.objectContaining({ start: 5 }) }));
    expect(mocks.placeHighlight).toHaveBeenCalledWith("s1", "h1");
    expect(highlights.refresh).toHaveBeenCalledWith("h1");
    expect(onQuoted).toHaveBeenCalled();
  });

  it("tells which highlights it no longer has the words of, and goes to the one asked for", async () => {
    mocks.lookup.mockResolvedValue([]);
    const here = drawnItem("h1", "系統二", 11, "系統一很快，", "很慢。");
    const gone = drawnItem("h2", "系統三", 11, "", "");
    const onLost = vi.fn();
    const onShown = vi.fn();
    const control: { current: ArticleControl | null } = { current: null };
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    render(<ArticleView article={article} highlights={docHighlights([here, gone])} at="h1" control={control}
      onLost={onLost} onShown={onShown} onMention={() => {}} onShowBacklinks={() => {}} />);
    expect(onLost).toHaveBeenCalledWith(new Set(["h2"]));
    await waitFor(() => expect(onShown).toHaveBeenCalled());
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(control.current!.show("h2")).toBe(false);
    expect(control.current!.show("h1")).toBe(true);
  });
});

describe("ArticleEditor", () => {
  it("keeps typing as a draft on this device and saves on Ctrl/⌘ S, from the version it opened, stopping at a conflict", async () => {
    localStorage.clear();
    const { ArticleEditor } = await import("../src/reader/ArticleEditor");
    const article: ArticleRecord = { id: "a1", title: "T", body: "原文", version: 3, createdAt: 1, updatedAt: 1 };
    mocks.update.mockResolvedValueOnce({ ...article, title: "新標題", version: 4 });
    const onSaved = vi.fn();
    render(<ArticleEditor article={article} onSaved={onSaved} onDone={() => {}} onReload={() => {}} />);
    const input = screen.getByRole("textbox", { name: "標題" });
    fireEvent.change(input, { target: { value: "新標題" } });
    expect(screen.getByRole("status").textContent).toBe("尚未存到伺服器 · 草稿在這台裝置");
    // typing sends nothing; the draft is kept on this device
    await waitFor(() => expect(JSON.parse(localStorage.getItem("think.articleDraft.a1") ?? "null")).toMatchObject({ title: "新標題", body: "原文", base: 3 }));
    expect(mocks.update).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "s", ctrlKey: true });
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("a1", { base: 3, title: "新標題", body: "原文" }, {}));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("已存到伺服器"));
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ version: 4 }));
    expect(localStorage.getItem("think.articleDraft.a1")).toBeNull();

    mocks.update.mockRejectedValueOnce(new ApiError(409, "conflict", { error: "conflict", version: 9 }));
    fireEvent.change(input, { target: { value: "再改" } });
    fireEvent.keyDown(input, { key: "s", ctrlKey: true });
    await waitFor(() => expect(mocks.update).toHaveBeenLastCalledWith("a1", { base: 4, title: "再改", body: "原文" }, {}));
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByRole("status").textContent).toBe("已在其他地方更新");
    await act(async () => {});
  });

  it("goes on with a draft left on this device", async () => {
    localStorage.clear();
    localStorage.setItem("think.articleDraft.a1", JSON.stringify({ title: "草稿標題", body: "草稿", base: 2, at: 1 }));
    const { ArticleEditor } = await import("../src/reader/ArticleEditor");
    const article: ArticleRecord = { id: "a1", title: "T", body: "原文", version: 2, createdAt: 1, updatedAt: 1 };
    mocks.update.mockResolvedValueOnce({ ...article, title: "草稿標題", version: 3 });
    const onDone = vi.fn();
    render(<ArticleEditor article={article} onSaved={() => {}} onDone={onDone} onReload={() => {}} />);
    expect((screen.getByRole("textbox", { name: "標題" }) as HTMLInputElement).value).toBe("草稿標題");
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("尚未存到伺服器 · 草稿在這台裝置"));
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("a1", { base: 2, title: "草稿標題", body: "草稿" }, {}));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(localStorage.getItem("think.articleDraft.a1")).toBeNull();
  });

  it("is saved once a title with spaces around it is saved (the server trims it)", async () => {
    localStorage.clear();
    const { ArticleEditor } = await import("../src/reader/ArticleEditor");
    // (its own id: an editor of the test before may still write its draft)
    const article: ArticleRecord = { id: "a-spaces", title: "T", body: "原文", version: 1, createdAt: 1, updatedAt: 1 };
    mocks.update.mockResolvedValueOnce({ ...article, title: "新標題", version: 2 });
    const onDone = vi.fn();
    render(<ArticleEditor article={article} onSaved={() => {}} onDone={onDone} onReload={() => {}} />);
    fireEvent.change(screen.getByRole("textbox", { name: "標題" }), { target: { value: "新標題 " } });
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(localStorage.getItem("think.articleDraft.a-spaces")).toBeNull();
  });

  it("ignores a draft that says what the server already has, and starts from the server's version", async () => {
    localStorage.clear();
    localStorage.setItem("think.articleDraft.a1", JSON.stringify({ title: "T", body: "原文", base: 1, at: 1 }));
    const { ArticleEditor } = await import("../src/reader/ArticleEditor");
    const article: ArticleRecord = { id: "a1", title: "T", body: "原文", version: 5, createdAt: 1, updatedAt: 1 };
    mocks.update.mockResolvedValueOnce({ ...article, title: "改", version: 6 });
    render(<ArticleEditor article={article} onSaved={() => {}} onDone={() => {}} onReload={() => {}} />);
    const input = screen.getByRole("textbox", { name: "標題" });
    fireEvent.change(input, { target: { value: "改" } });
    fireEvent.keyDown(input, { key: "s", ctrlKey: true });
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("a1", { base: 5, title: "改", body: "原文" }, {}));
    await act(async () => {});
  });

  it("saves what was typed when it closes, even with a save still under way", async () => {
    localStorage.clear();
    const { ArticleEditor } = await import("../src/reader/ArticleEditor");
    const article: ArticleRecord = { id: "a1", title: "T", body: "原文", version: 1, createdAt: 1, updatedAt: 1 };
    let finish!: (a: ArticleRecord) => void;
    mocks.update.mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    mocks.update.mockResolvedValueOnce({ ...article, title: "第二次", version: 3 });
    const view = render(<ArticleEditor article={article} onSaved={() => {}} onDone={() => {}} onReload={() => {}} />);
    const input = screen.getByRole("textbox", { name: "標題" });
    fireEvent.change(input, { target: { value: "第一次" } });
    fireEvent.keyDown(input, { key: "s", ctrlKey: true });
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    fireEvent.change(input, { target: { value: "第二次" } });
    view.unmount();
    await act(async () => { finish({ ...article, title: "第一次", version: 2 }); });
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(2));
    expect(mocks.update.mock.calls[1]!.slice(0, 2)).toEqual(["a1", { base: 2, title: "第二次", body: "原文" }]);
  });
});

const feed = (id: string, title: string, extra: Record<string, unknown> = {}) =>
  ({ id, url: `https://${id}.example/rss`, title, createdAt: 1, updatedAt: 1, unread: 1, ...extra });
const entry = (id: string, title: string, feedId = "f1") =>
  // local noon: the day shown is the same in every time zone
  ({ id, origin: "feed" as const, feedId, feedTitle: feedId === "f1" ? "部落格" : "新聞", url: `https://x.example/${id}`, title, summary: `${title} 的摘要`, fetchedAt: 1, publishedAt: new Date(2026, 9, 1, 12).getTime() });

describe("InboxView", () => {
  /** 全部 shows every entry at once: the list is there once the first is */
  const open = async (title: string) => { await screen.findAllByText(new RegExp(`^${title} · `)); };

  it("lists every subscription's entries in one list as they come (newest first), each naming its subscription", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", { unread: 2 }), feed("f2", "新聞", { unread: 1 }), feed("f3", "週報", { unread: 0 })]);
    mocks.inbox.mockResolvedValue([entry("i3", "新聞那篇", "f2"), entry("i1", "第一篇"), entry("i2", "第二篇")]);
    render(<InboxView onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />);
    await screen.findByText("新聞那篇");
    expect(mocks.inbox).toHaveBeenCalledTimes(1);
    expect(mocks.inbox).toHaveBeenCalledWith({});
    const items = [...document.querySelectorAll(".inbox-item")];
    expect(items.map((i) => [i.querySelector(".inbox-title")!.textContent, i.querySelector(".inbox-meta-text")!.textContent])).toEqual([
      ["新聞那篇", "新聞 · 10/1"], ["第一篇", "部落格 · 10/1"], ["第二篇", "部落格 · 10/1"],
    ]);
    // one list: no section, no 全部略過 per subscription
    expect(document.querySelector(".inbox-group-head")).toBeNull();
    expect(screen.queryByRole("button", { name: /全部略過/ })).toBeNull();
    expect(screen.getByText("3 篇")).toBeTruthy();
  });

  it("counts each subscription from what 全部's list holds, though the counts were read before more came in", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", { unread: 0 }), feed("f2", "新聞", { unread: 4 })]);
    mocks.inbox.mockResolvedValue([entry("i1", "第一篇"), entry("i2", "第二篇")]);
    render(<InboxView onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />);
    const side = await screen.findByRole("navigation", { name: "訂閱" });
    expect(await within(side).findByRole("link", { name: "部落格，2 篇未讀" })).toBeTruthy();
    expect(within(side).getByRole("link", { name: "新聞" })).toBeTruthy();
    expect(within(side).getByRole("link", { name: "全部，2 篇未讀" })).toBeTruthy();
  });

  it("puts one in 文件 from 放到文件's folders, and skips another (復原 brings it back), counting down", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", { unread: 2 })]);
    mocks.listFolders.mockResolvedValue([folder("d1", "讀書")]);
    mocks.inbox.mockResolvedValue([entry("i1", "第一篇"), entry("i2", "第二篇")]);
    mocks.keepInboxItem.mockResolvedValue({ existing: false, article: { id: "a1", title: "第一篇" } });
    mocks.skipInboxItem.mockResolvedValue(undefined);
    mocks.unskipInboxItem.mockResolvedValue(undefined);
    const onOpenArticle = vi.fn();
    const onChanged = vi.fn();
    render(<InboxView onRead={() => {}} onOpenArticle={onOpenArticle} onChanged={onChanged} />);
    await open("部落格");
    await screen.findByText("第一篇");
    expect(screen.getByText("第一篇 的摘要")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "放到文件" })[0]!);
    // 未分類 first, then every folder
    expect(screen.getAllByRole("menuitem").map((b) => b.textContent)).toEqual(["未分類", "讀書"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "讀書" }));
    await waitFor(() => expect(mocks.keepInboxItem).toHaveBeenCalledWith("i1", "d1"));
    await waitFor(() => expect(screen.queryByText("第一篇 的摘要")).toBeNull());
    expect(screen.getByText(/已放到文件「讀書」：第一篇/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "部落格，1 篇未讀" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "打開" }));
    expect(onOpenArticle).toHaveBeenCalledWith("a1");
    fireEvent.click(screen.getByRole("button", { name: "略過" }));
    await waitFor(() => expect(mocks.skipInboxItem).toHaveBeenCalledWith("i2"));
    await screen.findByText(/收件匣是空的/);
    expect(onChanged).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "復原" }));
    await waitFor(() => expect(mocks.unskipInboxItem).toHaveBeenCalledWith("i2"));
  });

  it("shows an entry as its title (read in the inbox), ↗ to the original, its subscription and date, a summary, and its buttons", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格")]);
    mocks.inbox.mockResolvedValue([entry("i1", "第一篇")]);
    mocks.readInboxItem.mockResolvedValue({ article: { id: "a1", title: "第一篇" }, inDocs: false });
    mocks.inboxArticle.mockResolvedValue({ id: "a1", title: "第一篇", body: "" });
    const onRead = vi.fn();
    render(<InboxView onRead={onRead} onOpenArticle={() => {}} onChanged={() => {}} />);
    await open("部落格");
    const item = (await screen.findByText("第一篇")).closest(".inbox-item") as HTMLElement;
    const title = screen.getByRole("link", { name: "第一篇" });
    // each button says which entry it is for
    expect(screen.getByRole("button", { name: "閱讀" }).getAttribute("aria-describedby")).toBe(title.id);
    const original = screen.getByRole("link", { name: "在新分頁打開原文：第一篇" });
    expect(original.getAttribute("href")).toBe("https://x.example/i1");
    expect(original.getAttribute("target")).toBe("_blank");
    expect(original.getAttribute("rel")).toContain("noopener");
    expect(item.querySelector(".inbox-meta-text")!.textContent).toBe("部落格 · 10/1");
    expect(item.textContent).toContain("第一篇 的摘要");
    expect([...item.querySelectorAll("button:not(.info-tip)")].map((b) => b.textContent)).toEqual(["閱讀", "翻譯", "放到文件 ▾", "略過"]);
    // what matters less is an icon at the right end of the line under the title, its words its name: how long it has, as a ring
    expect(item.querySelector(".inbox-meta .inbox-left")).not.toBeNull();
    expect(item.querySelector(".inbox-left")!.getAttribute("aria-label")).toMatch(/^還剩 \d+ 天$/);
    expect(item.querySelector(".inbox-left .days-ring")).not.toBeNull();
    expect(item.querySelector(".inbox-full")).toBeNull();
    // the title reads it here: the full text fetched once, then opened
    fireEvent.click(title);
    await waitFor(() => expect(mocks.readInboxItem).toHaveBeenCalledWith("i1"));
    await waitFor(() => expect(onRead).toHaveBeenCalledWith("a1"));
    await waitFor(() => expect(within(item).getByRole("button", { name: "已抓全文" })).toBeTruthy());
  });

  it("says that what is not kept leaves after 30 days, translated or not", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格")]);
    mocks.inbox.mockResolvedValue([]);
    render(<InboxView onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />);
    expect(screen.getByText(/30 天後自動移除/).textContent).toContain("翻譯過的也一樣");
  });

  it("dates an entry without a date by when it came in", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格")]);
    mocks.inbox.mockResolvedValue([{ ...entry("i1", "第一篇"), publishedAt: undefined, fetchedAt: new Date(2026, 9, 7, 12).getTime() }]);
    render(<InboxView onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />);
    await open("部落格");
    expect((await screen.findByText("部落格 · 10/7")).className).toContain("inbox-meta-text");
  });

  it("translates an entry from its card: the full text fetched first, how far it has gone, then the list again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mocks.listFeeds.mockResolvedValue([feed("f1", "部落格")]);
      mocks.inbox.mockResolvedValue([entry("i1", "第一篇")]);
      mocks.readInboxItem.mockResolvedValue({ article: { id: "a1", title: "第一篇" }, inDocs: false });
      mocks.inboxArticle.mockResolvedValue({ id: "a1", title: "第一篇", body: "short", version: 1, createdAt: 1, updatedAt: 1 });
      mocks.translateArticle.mockResolvedValue({ state: "queued" });
      mocks.translationProgress.mockResolvedValue({ state: "running", done: 1, total: 2, body: "" });
      render(<InboxView onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />);
      await open("部落格");
      const item = (await screen.findByText("第一篇")).closest(".inbox-item") as HTMLElement;
      fireEvent.click(within(item).getByRole("button", { name: "翻譯" }));
      await waitFor(() => expect(mocks.translateArticle).toHaveBeenCalledWith("a1"));
      expect(mocks.readInboxItem).toHaveBeenCalledWith("i1");
      expect(await within(item).findByText(/排隊翻譯中/)).toBeTruthy();
      expect(within(item).queryByRole("button", { name: "翻譯" })).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
      expect(within(item).getByText(/翻譯中 1\/2/)).toBeTruthy();
      mocks.translationProgress.mockResolvedValue({ state: "idle" });
      const calls = mocks.inbox.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
      await waitFor(() => expect(mocks.inbox.mock.calls.length).toBeGreaterThan(calls));
      expect(within(item).queryByRole("button", { name: "取消" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds each entry's buttons while its full text is fetched, and only that entry's", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", { unread: 2 })]);
    mocks.inbox.mockResolvedValue([entry("i1", "第一篇"), entry("i2", "第二篇")]);
    const answers: ((r: unknown) => void)[] = [];
    mocks.readInboxItem.mockImplementation(() => new Promise((r) => answers.push(r)));
    render(<InboxView onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />);
    await open("部落格");
    const buttons = async (title: string) =>
      [...((await screen.findByText(title)).closest(".inbox-item") as HTMLElement).querySelectorAll<HTMLButtonElement>("button:not(.info-tip)")];
    fireEvent.click((await buttons("第一篇"))[0]!);
    expect((await buttons("第一篇")).map((b) => [b.textContent, b.disabled])).toEqual([["處理中…", true], ["翻譯", true], ["放到文件 ▾", true], ["略過", true]]);
    expect((await buttons("第二篇")).every((b) => !b.disabled)).toBe(true);
    fireEvent.click((await buttons("第二篇"))[0]!);
    await act(async () => { answers[0]!({ article: { id: "a1", title: "第一篇" }, inDocs: false }); });
    await waitFor(async () => expect((await buttons("第一篇")).every((b) => !b.disabled)).toBe(true));
    expect((await buttons("第二篇")).every((b) => b.disabled)).toBe(true);
    expect(mocks.readInboxItem).toHaveBeenCalledTimes(2);
  });

  it("takes what 全部略過 skipped on a subscription out of 全部 too", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", { unread: 2 }), feed("f2", "新聞", { unread: 1 })]);
    let skippedAll = false;
    mocks.inbox.mockImplementation(async ({ feedId }: { feedId?: string }) =>
      skippedAll ? (feedId ? [] : [entry("i3", "新聞那篇", "f2")])
        : feedId ? [entry("i1", "第一篇"), entry("i2", "第二篇")] : [entry("i3", "新聞那篇", "f2"), entry("i1", "第一篇"), entry("i2", "第二篇")]);
    mocks.skipFeed.mockImplementation(async () => { skippedAll = true; return { skipped: 2 }; });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const view = (feedId?: string) => <InboxView feedId={feedId} onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />;
    const { rerender } = render(view());
    await screen.findByText("新聞那篇");
    rerender(view("f1"));
    fireEvent.click(await screen.findByRole("button", { name: "全部略過 部落格" }));
    expect(confirm.mock.calls[0]![0]).toContain("2 篇");
    await waitFor(() => expect(mocks.skipFeed).toHaveBeenCalledWith("f1"));
    rerender(view());
    expect(await screen.findByText("新聞那篇")).toBeTruthy();
    expect(screen.queryByText("第一篇")).toBeNull();
    confirm.mockRestore();
  });

  it("lists 待辦, 全部 and every subscription by name in its side column, with what waits, marking the one shown", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", { unread: 2 }), feed("f2", "新聞", { unread: 0 }), feed("f3", "週報", { unread: 5 })]);
    mocks.inbox.mockResolvedValue(["一", "二", "三", "四", "五"].map((t, i) => entry(`i${i}`, t, "f3")));
    const onPicked = vi.fn();
    render(<InboxView feedId="f3" onPicked={onPicked} onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />);
    const side = await screen.findByRole("navigation", { name: "訂閱" });
    await waitFor(() => expect(within(side).getAllByRole("link").length).toBe(5));
    // by stroke count, as the reader's tree sorts; the count is read out as unread
    const links = within(side).getAllByRole("link");
    expect(links.map((a) => [a.querySelector(".inbox-side-name")!.textContent, a.getAttribute("href"), a.getAttribute("aria-current")])).toEqual([
      ["待辦", "/inbox/todos", null], ["全部", "/inbox", null], ["部落格", "/inbox/f1", null], ["週報", "/inbox/f3", "page"], ["新聞", "/inbox/f2", null],
    ]);
    expect(within(side).getByRole("link", { name: "全部，7 篇未讀" })).toBe(links[1]);
    expect(within(side).getByRole("link", { name: "週報，5 篇未讀" })).toBe(links[3]);
    expect(within(side).getByRole("link", { name: "新聞" })).toBe(links[4]);
    fireEvent.click(within(side).getByRole("link", { name: /^部落格/ }));
    expect(onPicked).toHaveBeenCalled();
    fireEvent.click(within(side).getByRole("button", { name: "管理訂閱" }));
    expect(screen.getByRole("dialog", { name: "管理訂閱" })).toBeTruthy();
  });

  it("shows one subscription's entries at once, with 全部略過 at the top", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", { unread: 2 }), feed("f2", "新聞", { unread: 1 })]);
    mocks.inbox.mockResolvedValue([entry("i1", "第一篇"), entry("i2", "第二篇")]);
    mocks.skipFeed.mockResolvedValue({ skipped: 2 });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<InboxView feedId="f1" onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />);
    expect(await screen.findByRole("heading", { level: 1, name: "部落格" })).toBeTruthy();
    expect(await screen.findByText("第一篇")).toBeTruthy();
    expect(mocks.inbox).toHaveBeenCalledWith({ feedId: "f1" });
    expect(screen.getByText("2 篇")).toBeTruthy();
    // no sections: the other subscription is in the side column alone
    expect(document.querySelector(".inbox-group-head")).toBeNull();
    expect(screen.queryByRole("button", { name: "全部略過 新聞" })).toBeNull();
    mocks.inbox.mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "全部略過 部落格" }));
    await waitFor(() => expect(mocks.skipFeed).toHaveBeenCalledWith("f1"));
    expect(await screen.findByText("這個訂閱沒有等著處理的文章。")).toBeTruthy();
    expect(screen.getByRole("button", { name: "全部略過 部落格" })).toHaveProperty("disabled", true);
    confirm.mockRestore();
  });

  it("asks again for a subscription that failed to load, once it is opened again", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格"), feed("f2", "新聞")]);
    mocks.inbox.mockRejectedValueOnce(new Error("offline")).mockResolvedValue([entry("i1", "第一篇")]);
    const view = (feedId: string) => <InboxView feedId={feedId} onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />;
    const { rerender } = render(view("f1"));
    expect(await screen.findByText("載入失敗，請稍後再試")).toBeTruthy();
    rerender(view("f2"));
    rerender(view("f1"));
    expect(await screen.findByText("第一篇")).toBeTruthy();
  });

  it("drops an answer from before 全部略過, which would bring the skipped entries back", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", { unread: 2 })]);
    let first!: (items: unknown) => void;
    mocks.inbox.mockReturnValueOnce(new Promise((r) => { first = r; })).mockResolvedValue([]);
    mocks.skipFeed.mockResolvedValue({ skipped: 2 });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<InboxView feedId="f1" onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />);
    const skipAll = await screen.findByRole("button", { name: "全部略過 部落格" });
    // the button may be there before the list is asked for: the answer from before has to be on its way
    await waitFor(() => expect(mocks.inbox).toHaveBeenCalledTimes(1));
    fireEvent.click(skipAll);
    expect(await screen.findByText("這個訂閱沒有等著處理的文章。")).toBeTruthy();
    await act(async () => { first([entry("i1", "第一篇"), entry("i2", "第二篇")]); });
    expect(screen.queryByText("第一篇")).toBeNull();
    expect(screen.queryByText(/^\d+ 篇$/)).toBeNull();
    confirm.mockRestore();
  });

  it("counts what a subscription's list holds, though the counts were read before more came in", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", { unread: 0 })]);
    mocks.inbox.mockResolvedValue([entry("i1", "第一篇"), entry("i2", "第二篇")]);
    render(<InboxView feedId="f1" onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />);
    expect(await screen.findByText("第一篇")).toBeTruthy();
    expect(screen.getByText("2 篇")).toBeTruthy();
    expect(screen.getByRole("button", { name: "全部略過 部落格" })).toHaveProperty("disabled", false);
  });

  it("leaves the word about the last subscription behind on another", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格"), feed("f2", "新聞")]);
    mocks.inbox.mockResolvedValue([entry("i1", "第一篇")]);
    mocks.keepInboxItem.mockResolvedValue({ existing: false, article: { id: "a1", title: "第一篇" } });
    const view = (feedId: string) => <InboxView feedId={feedId} onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />;
    const { rerender } = render(view("f1"));
    fireEvent.click(await screen.findByRole("button", { name: "放到文件" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "未分類" }));
    expect(await screen.findByText(/已放到文件「未分類」：/)).toBeTruthy();
    rerender(view("f2"));
    expect(screen.queryByText(/已放到文件「/)).toBeNull();
  });

  it("says when the subscription asked for is not there", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格")]);
    render(<InboxView feedId="gone" onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />);
    expect(await screen.findByText(/找不到這個訂閱/)).toBeTruthy();
    expect(mocks.inbox).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "回到全部" }).getAttribute("href")).toBe("/inbox");
  });

  it("says why an entry could not be read", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格")]);
    mocks.inbox.mockResolvedValue([entry("i1", "第一篇")]);
    mocks.readInboxItem.mockRejectedValue(new ApiError(422, "no_content", {}));
    render(<InboxView onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />);
    await open("部落格");
    fireEvent.click(await screen.findByRole("button", { name: "閱讀" }));
    expect((await screen.findByRole("alert")).textContent).toContain("找不到可以閱讀的正文");
    expect(screen.getByText("第一篇")).toBeTruthy();
  });

  it("says when there are no subscriptions, or nothing waits", async () => {
    mocks.listFeeds.mockResolvedValue([]);
    mocks.inbox.mockResolvedValue([]);
    render(<InboxView onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />);
    await screen.findByText(/還沒有訂閱/);
    cleanup();
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", { unread: 0 })]);
    render(<InboxView onRead={() => {}} onOpenArticle={() => {}} onChanged={() => {}} />);
    await screen.findByText(/收件匣是空的/);
  });
});

describe("FeedsDialog", () => {
  it("subscribes, says why one failed, and unsubscribes after asking", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格", { lastError: "timeout" })]);
    mocks.subscribeFeed.mockRejectedValueOnce(new ApiError(422, "no_feed", {})).mockResolvedValueOnce({ existing: false, feed: feed("f2", "新聞") });
    mocks.unsubscribeFeed.mockResolvedValue(undefined);
    const onChanged = vi.fn();
    render(<FeedsDialog onClose={() => {}} onChanged={onChanged} />);
    // the first one is chosen: its form says how its last fetch went
    const detail = await screen.findByRole("form", { name: "訂閱 部落格" });
    expect(within(detail).getByText(/失敗：網站回應太慢/)).toBeTruthy();
    expect(screen.getByTitle("上次更新失敗")).toBeTruthy();
    const url = screen.getByRole("textbox", { name: "網址" });
    fireEvent.change(url, { target: { value: "https://none.example/" } });
    fireEvent.click(screen.getByRole("button", { name: "訂閱" }));
    expect((await screen.findByRole("alert")).textContent).toContain("找不到 RSS 或 Atom");
    fireEvent.change(url, { target: { value: "https://news.example/" } });
    fireEvent.click(screen.getByRole("button", { name: "訂閱" }));
    await waitFor(() => expect(mocks.subscribeFeed).toHaveBeenLastCalledWith("https://news.example/"));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(within(screen.getByRole("form", { name: "訂閱 部落格" })).getByRole("button", { name: "取消訂閱" }));
    await waitFor(() => expect(mocks.unsubscribeFeed).toHaveBeenCalledWith("f1"));
    confirm.mockRestore();
  });

  it("renames a subscription and moves it to another address, saying why an address is refused", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格"), feed("f2", "新聞")]);
    mocks.updateFeed.mockRejectedValueOnce(new ApiError(409, "already_subscribed", {})).mockResolvedValue(feed("f2", "新聞台"));
    render(<FeedsDialog onClose={() => {}} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /新聞/ }));
    const detail = screen.getByRole("form", { name: "訂閱 新聞" });
    const save = within(detail).getByRole("button", { name: "儲存" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const address = within(detail).getByRole("textbox", { name: "RSS 網址" }) as HTMLInputElement;
    expect(address.value).toBe("https://f2.example/rss");
    fireEvent.change(address, { target: { value: "https://f1.example/rss" } });
    fireEvent.click(save);
    expect((await screen.findByRole("alert")).textContent).toBe("已經訂閱過這個網址了。");
    fireEvent.change(address, { target: { value: " https://moved.example/rss " } });
    fireEvent.change(within(detail).getByRole("textbox", { name: "名稱" }), { target: { value: "新聞台" } });
    fireEvent.click(save);
    await waitFor(() => expect(mocks.updateFeed).toHaveBeenLastCalledWith("f2", { title: "新聞台", url: "https://moved.example/rss" }));
    expect((await screen.findByRole("status")).textContent).toContain("已改成從新網址讀「新聞台」");
  });

  it("makes, renames and deletes groups, and puts each subscription in one", async () => {
    mocks.listFeeds.mockResolvedValue([feed("f1", "部落格"), { ...feed("f2", "新聞"), groupId: "g1" }]);
    mocks.listFeedGroups.mockResolvedValue([{ id: "g1", name: "技術", createdAt: 1, updatedAt: 1 }]);
    mocks.createFeedGroup.mockResolvedValue({ id: "g2", name: "中文", createdAt: 1, updatedAt: 1 });
    mocks.renameFeedGroup.mockResolvedValue({ id: "g1", name: "程式", createdAt: 1, updatedAt: 1 });
    mocks.deleteFeedGroup.mockResolvedValue(undefined);
    mocks.updateFeed.mockResolvedValue(feed("f1", "部落格"));
    const onChanged = vi.fn();
    render(<FeedsDialog onClose={() => {}} onChanged={onChanged} />);
    // by group, the ungrouped last
    const list = await screen.findByRole("navigation", { name: "訂閱清單" });
    await within(list).findByRole("region", { name: "技術" });
    expect(within(within(list).getByRole("region", { name: "技術" })).getByRole("button", { name: /新聞/ })).toBeTruthy();
    expect(within(within(list).getByRole("region", { name: "未分組" })).getByRole("button", { name: /部落格/ })).toBeTruthy();
    // 新聞 (in the first section) is chosen first
    const groupOf = () => within(screen.getByRole("form", { name: "訂閱 新聞" })).getByRole("radiogroup", { name: "分組" });
    expect(within(groupOf()).getAllByRole("radio").map((r) => [r.textContent, r.getAttribute("aria-checked")]))
      .toEqual([["未分組", "false"], ["技術", "true"]]);
    fireEvent.click(within(groupOf()).getByRole("radio", { name: "未分組" }));
    await waitFor(() => expect(mocks.updateFeed).toHaveBeenCalledWith("f2", { groupId: null }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    fireEvent.click(within(list).getByRole("button", { name: /部落格/ }));
    fireEvent.click(within(within(screen.getByRole("form", { name: "訂閱 部落格" })).getByRole("radiogroup", { name: "分組" })).getByRole("radio", { name: "技術" }));
    await waitFor(() => expect(mocks.updateFeed).toHaveBeenLastCalledWith("f1", { groupId: "g1" }));

    const prompt = vi.spyOn(window, "prompt").mockReturnValueOnce(" 中文 ").mockReturnValueOnce("程式");
    fireEvent.click(screen.getByRole("button", { name: "＋ 新增分組" }));
    await waitFor(() => expect(mocks.createFeedGroup).toHaveBeenCalledWith("中文"));
    fireEvent.click(screen.getByRole("button", { name: "分組 技術 的選項" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "改名" }));
    await waitFor(() => expect(mocks.renameFeedGroup).toHaveBeenCalledWith("g1", "程式"));
    prompt.mockRestore();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "分組 技術 的選項" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "刪除分組" }));
    expect(confirm.mock.calls[0]![0]).toContain("裡面的訂閱會變成未分組");
    await waitFor(() => expect(mocks.deleteFeedGroup).toHaveBeenCalledWith("g1"));
    confirm.mockRestore();
  });

  it("imports an OPML file and reports each subscription", async () => {
    mocks.listFeeds.mockResolvedValue([]);
    mocks.importOpml.mockResolvedValue([
      { url: "https://a.example/rss", title: "A", status: "added", feedId: "f1" },
      { url: "https://b.example/rss", title: "B", status: "failed", error: "fetch_failed" },
    ]);
    render(<FeedsDialog onClose={() => {}} onChanged={() => {}} />);
    const file = new File(["<opml/>"], "subs.opml", { type: "text/xml" });
    fireEvent.change(screen.getByLabelText(/匯入 OPML/), { target: { files: [file] } });
    await waitFor(() => expect(mocks.importOpml).toHaveBeenCalledWith("<opml/>"));
    expect((await screen.findByRole("status")).textContent).toContain("新增 1 個，1 個失敗");
  });
});
