import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ApiError } from "../src/api/client";
import type { BoardPanel } from "../src/space-panel/board-panel";
import { SpacePanel } from "../src/space-panel/SpacePanel";

const spaceApi = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), elements: vi.fn(), articles: vi.fn(), article: vi.fn(), folders: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, listSpaces: spaceApi.list, createSpace: spaceApi.create, getElements: spaceApi.elements,
    listArticles: spaceApi.articles, getArticle: spaceApi.article, listFolders: spaceApi.folders } };
});
/** each kind's editor (Excalidraw, the mind map): here it says which board it shows, and lets a test use its panel */
const boards = vi.hoisted(() => ({ last: null as null | { editor: string; spaceId: string; panel?: BoardPanel } }));
vi.mock("../src/pages/CanvasPage", () => ({
  SpaceCanvas: (props: { data: { space: { id: string } }; panel?: BoardPanel }) => {
    boards.last = { editor: "canvas", spaceId: props.data.space.id, panel: props.panel };
    return <div data-testid="canvas">{props.data.space.id}{props.panel?.focus ? `@${props.panel.focus}` : ""}</div>;
  },
}));
vi.mock("../src/mindmap/MindMapPage", () => ({
  MindMapPage: (props: { data: { space: { id: string } }; panel?: BoardPanel }) => {
    boards.last = { editor: "mindmap", spaceId: props.data.space.id, panel: props.panel };
    return <div data-testid="mindmap">{props.data.space.id}{props.panel?.focus ? `@${props.panel.focus}` : ""}</div>;
  },
}));
/** an article in the panel: here it says which, and lets a test click what it mentions */
vi.mock("../src/reader/ArticleView", () => ({
  ArticleView: (props: { article: { id: string; title: string }; inbox?: boolean; onMention(id: string): void }) => (
    <div data-testid="article">{props.article.title}{props.inbox ? "（只讀）" : ""}
      <button type="button" onClick={() => props.onMention("m1")}>提及</button></div>
  ),
}));
const mentions = vi.hoisted(() => ({ summary: undefined as unknown }));
vi.mock("../src/cards/mention-resolver", () => ({
  openMention: (_id: string, open: (summary: unknown) => void) => open(mentions.summary),
}));
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: true, loading: false }) }));

const listed = (id: string, name: string, editedAt: number, kind?: "mindmap") =>
  ({ id, name, createdAt: 0, updatedAt: 0, editedAt, ...(kind ? { kind } : {}) });
const read = (id: string, kind?: "mindmap") =>
  ({ space: listed(id, "白板", 0, kind), elements: [], revision: 1, cardRevision: 0, sharedCards: {} });
/** the board the panel opens, once read */
const opened = (testId: "canvas" | "mindmap") => screen.findByTestId(testId);

const article = (id: string, title: string, updatedAt: number, folderId?: string) =>
  ({ id, title, ...(folderId ? { folderId } : {}), version: 1, createdAt: 0, updatedAt });
/** the rows of the list, by their names: name（kind） */
const rows = () => screen.getAllByRole("button").filter((b) => b.classList.contains("panel-picker-row")).map((b) => b.getAttribute("aria-label"));

beforeEach(() => {
  spaceApi.list.mockResolvedValue([]);
  spaceApi.articles.mockResolvedValue([]);
  spaceApi.folders.mockResolvedValue([]);
  spaceApi.elements.mockImplementation(async (id: string) => read(id, id.startsWith("mm") ? "mindmap" : undefined));
});
afterEach(() => { cleanup(); spaceApi.list.mockReset(); spaceApi.create.mockReset(); spaceApi.elements.mockReset();
  spaceApi.articles.mockReset(); spaceApi.article.mockReset(); spaceApi.folders.mockReset(); boards.last = null; mentions.summary = undefined; });

function renderPanel(spaceId: string | null, extra: Partial<Parameters<typeof SpacePanel>[0]> = {}) {
  const props = { spaceId, onPick: vi.fn(), onPickArticle: vi.fn(), onClose: vi.fn(), onPage: vi.fn(), control: { current: null }, ...extra };
  return { props, ...render(<SpacePanel {...props} />) };
}

describe("SpacePanel", () => {
  it("starts at the list of boards and articles, the last edited first, each named with what it is, and no new board", async () => {
    spaceApi.list.mockResolvedValue([listed("a", "舊白板", 1), listed("mm1", "原子習慣", 9, "mindmap")]);
    spaceApi.articles.mockResolvedValue([article("x", "筆記", 5, "f2")]);
    spaceApi.folders.mockResolvedValue([{ id: "f1", name: "讀書", createdAt: 0, updatedAt: 0 }, { id: "f2", name: "心理學", parentId: "f1", createdAt: 0, updatedAt: 0 }]);
    const { props } = renderPanel(null);
    expect(screen.getByRole("complementary", { name: "旁邊的面板" })).toBeTruthy();
    await waitFor(() => expect(rows()).toEqual(["原子習慣（心智圖）", "筆記（文章）", "舊白板（白板）"]));
    expect(screen.getByRole("button", { name: "筆記（文章）" }).querySelector(".panel-picker-meta")?.textContent).toMatch(/^文章 · 讀書 \/ 心理學 · /);
    expect(screen.queryByRole("button", { name: "新增白板" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "搜尋白板與文章" }));
    fireEvent.click(screen.getByRole("button", { name: "原子習慣（心智圖）" }));
    expect(props.onPick).toHaveBeenCalledWith("mm1");
    fireEvent.click(screen.getByRole("button", { name: "筆記（文章）" }));
    expect(props.onPickArticle).toHaveBeenCalledWith("x");
  });

  it("searches names and folders, shows only boards or articles, and opens the first found on Enter", async () => {
    spaceApi.list.mockResolvedValue([listed("a", "讀書會", 1), listed("b", "Atomic Habits", 3)]);
    spaceApi.articles.mockResolvedValue([article("x", "習慣筆記", 5, "f1")]);
    spaceApi.folders.mockResolvedValue([{ id: "f1", name: "atomic", createdAt: 0, updatedAt: 0 }]);
    const { props } = renderPanel(null);
    const box = screen.getByRole("searchbox", { name: "搜尋白板與文章" });
    await waitFor(() => expect(rows()).toHaveLength(3));
    fireEvent.change(box, { target: { value: "ATOMIC" } });
    expect(rows()).toEqual(["習慣筆記（文章）", "Atomic Habits（白板）"]);
    fireEvent.click(screen.getByRole("tab", { name: "白板" }));
    expect(rows()).toEqual(["Atomic Habits（白板）"]);
    fireEvent.click(screen.getByRole("tab", { name: "文章" }));
    expect(rows()).toEqual(["習慣筆記（文章）"]);
    fireEvent.click(screen.getByRole("tab", { name: "全部" }));
    fireEvent.change(box, { target: { value: "沒有" } });
    expect(screen.getByText("找不到符合「沒有」的白板或文章")).toBeTruthy();
    fireEvent.keyDown(box, { key: "Escape" });
    expect((box as HTMLInputElement).value).toBe("");
    fireEvent.change(box, { target: { value: "讀書" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(props.onPick).toHaveBeenCalledWith("a");
  });

  it("says when the list cannot be read", async () => {
    spaceApi.list.mockRejectedValue(new Error("down"));
    renderPanel(null);
    expect((await screen.findByRole("alert")).textContent).toContain("清單載入失敗");
  });

  it("shows the chosen space's canvas under its name, which opens the list over it, a link to the whole space, and 收起", async () => {
    spaceApi.list.mockResolvedValue([listed("sp1", "讀書會", 1), listed("sp2", "工作", 9)]);
    const { props } = renderPanel("sp1");
    expect((await opened("canvas")).textContent).toBe("sp1");
    expect(spaceApi.elements).toHaveBeenCalledWith("sp1");
    const name = screen.getByRole("button", { name: "換白板或文章" });
    await waitFor(() => expect(name.textContent).toContain("讀書會"));
    const whole = screen.getByRole("link", { name: "在新分頁開" }) as HTMLAnchorElement;
    expect(whole.getAttribute("href")).toBe("/s/sp1");
    expect(whole.target).toBe("_blank");
    fireEvent.click(name);
    expect(name.getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => expect(rows()).toEqual(["工作（白板）", "讀書會（白板）"]));
    expect(screen.getByRole("button", { name: "讀書會（白板）" }).getAttribute("aria-current")).toBe("true");
    // the board stays under the list
    expect(screen.getByTestId("canvas")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("searchbox", { name: "搜尋白板與文章" }), { key: "Escape" });
    expect(name.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("searchbox")).toBeNull();
    fireEvent.click(name);
    fireEvent.click(await screen.findByRole("button", { name: "工作（白板）" }));
    expect(props.onPick).toHaveBeenCalledWith("sp2");
    fireEvent.click(screen.getByRole("button", { name: "收起面板" }));
    expect(props.onClose).toHaveBeenCalled();
  });

  it("opens a mind map in its own editor, named in the menu as one", async () => {
    spaceApi.list.mockResolvedValue([listed("sp1", "讀書會", 1), listed("mm1", "原子習慣", 9, "mindmap")]);
    const { props } = renderPanel("mm1");
    expect((await opened("mindmap")).textContent).toBe("mm1");
    expect(screen.queryByTestId("canvas")).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "換白板或文章" }).textContent).toContain("原子習慣"));
    // what the map opens goes through the panel, as a free board's
    boards.last!.panel!.go({ spaceId: "sp1", elementId: "el9" });
    expect(props.onPick).toHaveBeenCalledWith("sp1", "el9");
    boards.last!.panel!.go({ articleId: "a1" });
    expect(props.onPage).toHaveBeenCalledWith("/read/a1");
  });

  it("says when the board is not there, or could not be read", async () => {
    spaceApi.elements.mockRejectedValueOnce(new ApiError(404, "not_found", null));
    renderPanel("gone");
    expect((await screen.findByText(/找不到這個白板/)).textContent).toContain("可能已經刪除");
    cleanup();
    spaceApi.elements.mockRejectedValueOnce(new Error("down"));
    renderPanel("down");
    expect((await screen.findByText(/載入失敗/)).textContent).toContain("down");
  });

  it("opens another space in itself, and anything else beside it", async () => {
    const { props } = renderPanel("sp1");
    await opened("canvas");
    boards.last!.panel!.go({ spaceId: "sp2", elementId: "el9" });
    expect(props.onPick).toHaveBeenCalledWith("sp2", "el9");
    boards.last!.panel!.go({ articleId: "a1" });
    expect(props.onPage).toHaveBeenCalledWith("/read/a1");
  });

  it("shows the element it was opened at", async () => {
    renderPanel("sp2", { focus: "el9" });
    expect((await opened("canvas")).textContent).toBe("sp2@el9");
    cleanup();
    renderPanel("mm2", { focus: "n1" });
    expect((await opened("mindmap")).textContent).toBe("mm2@n1");
  });

  it("opens the space again, read afresh, when a newer version is asked for", async () => {
    renderPanel("sp1");
    await opened("canvas");
    const first = boards.last!.panel!;
    first.reload();
    await waitFor(() => expect(boards.last!.panel).not.toBe(first));
    expect(spaceApi.elements).toHaveBeenCalledTimes(2);
  });

  it("greys out the article read beside it", async () => {
    spaceApi.articles.mockResolvedValue([article("a1", "舊筆記", 1), article("a3", "左邊這篇", 5)]);
    const { props } = renderPanel(null, { reading: "a3" });
    await waitFor(() => expect(rows()).toEqual(["左邊這篇（正在讀）", "舊筆記（文章）"]));
    expect((screen.getByRole("button", { name: "左邊這篇（正在讀）" }) as HTMLButtonElement).disabled).toBe(true);
    // Enter opens the first that can be opened
    fireEvent.keyDown(screen.getByRole("searchbox", { name: "搜尋白板與文章" }), { key: "Enter" });
    expect(props.onPickArticle).toHaveBeenCalledWith("a1");
  });

  it("shows an article only read, under its title, and opens it in a new tab", async () => {
    spaceApi.articles.mockResolvedValue([article("a1", "原子習慣筆記", 9)]);
    spaceApi.article.mockResolvedValue({ ...article("a1", "原子習慣筆記", 9), body: "內文" });
    renderPanel(null, { articleId: "a1" });
    expect((await screen.findByTestId("article")).textContent).toContain("原子習慣筆記（只讀）");
    expect(spaceApi.article).toHaveBeenCalledWith("a1");
    await waitFor(() => expect(screen.getByRole("button", { name: "換白板或文章" }).textContent).toContain("原子習慣筆記"));
    expect(screen.getByRole("link", { name: "在新分頁開" }).getAttribute("href")).toBe("/read/a1");
  });

  it("opens what the article mentions: an article or a board in the panel, a book beside it", async () => {
    spaceApi.article.mockResolvedValue({ ...article("a1", "筆記", 9), body: "內文" });
    const { props } = renderPanel(null, { articleId: "a1" });
    const mention = await screen.findByRole("button", { name: "提及" });
    mentions.summary = { status: "ok", kind: "article", id: "a2", title: "另一篇" };
    fireEvent.click(mention);
    expect(props.onPickArticle).toHaveBeenCalledWith("a2");
    mentions.summary = { status: "ok", kind: "space", id: "sp9", spaceId: "sp9", label: "白板" };
    fireEvent.click(mention);
    expect(props.onPick).toHaveBeenCalledWith("sp9", undefined);
    mentions.summary = { status: "ok", kind: "book", id: "b1", bookId: "b1", title: "書" };
    fireEvent.click(mention);
    expect(props.onPage).toHaveBeenCalledWith("/books/b1");
  });

  it("says when the article is not there", async () => {
    spaceApi.article.mockRejectedValue(new ApiError(404, "not_found", null));
    renderPanel(null, { articleId: "gone" });
    expect(await screen.findByText("找不到這篇文章，可能已經刪除。")).toBeTruthy();
  });
});
