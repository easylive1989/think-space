import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ArticleListItem, EbookRecord, FolderRecord, SpaceGroupRecord, SpaceListItem } from "@think/shared";
import { api } from "../src/api/client";
import { SpacesPage } from "../src/pages/SpacesPage";
import { togglePageSide } from "../src/shell/side";

const auth = vi.hoisted(() => ({ owner: true }));
vi.mock("../src/auth/auth", () => ({
  useAuth: () => ({ owner: auth.owner, loading: false, login: vi.fn(), logout: vi.fn() }),
}));
const shelf = vi.hoisted(() => ({
  spaces: [] as SpaceListItem[], groups: [] as SpaceGroupRecord[],
  articles: [] as ArticleListItem[], folders: [] as FolderRecord[], books: [] as EbookRecord[],
  update: vi.fn(), deleteGroup: vi.fn(),
}));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api,
    listSpaces: vi.fn(async () => shelf.spaces), listGroups: vi.fn(async () => shelf.groups),
    listArticles: vi.fn(async () => shelf.articles), listFolders: vi.fn(async () => shelf.folders),
    listFeeds: vi.fn(async () => []), listEbooks: vi.fn(async () => shelf.books),
    updateSpace: shelf.update, deleteGroup: shelf.deleteGroup } };
});

// editedAt: when the space or its canvas last changed; its own updatedAt is older
const space = (id: string, name: string, groupId?: string, editedAt = 0): SpaceListItem =>
  ({ id, name, createdAt: 0, updatedAt: 0, editedAt, ...(groupId ? { groupId } : {}) });
const group = (id: string, name: string): SpaceGroupRecord => ({ id, name, createdAt: 0, updatedAt: 0 });
const article = (id: string, title: string, folderId: string | undefined, updatedAt: number, sourceUrl?: string): ArticleListItem =>
  ({ id, title, version: 1, createdAt: 0, updatedAt, ...(folderId ? { folderId } : {}), ...(sourceUrl ? { sourceUrl } : {}) });
const MINUTE = 60_000;

beforeEach(() => {
  auth.owner = true;
  shelf.spaces = [space("s1", "原子習慣", "g1"), space("s2", "快思慢想")];
  shelf.groups = [group("g1", "習慣"), group("g2", "空的")];
  shelf.articles = [];
  shelf.folders = [];
  shelf.books = [];
  localStorage.clear();
  for (const list of [api.listSpaces, api.listGroups, api.listArticles, api.listFolders, api.listFeeds, api.listEbooks]) vi.mocked(list).mockClear();
});
afterEach(() => {
  cleanup(); shelf.update.mockReset(); shelf.deleteGroup.mockReset(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const section = (name: string) => screen.getByRole("region", { name });
const regions = () => screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"));

describe("SpacesPage for a visitor", () => {
  it("only says that its content is the owner's, and asks the server for nothing", async () => {
    auth.owner = false;
    render(<SpacesPage />);
    expect(screen.getByText("這裡的內容只有擁有者看得到")).toBeTruthy();
    expect(screen.getByRole("link", { name: "登入" }).getAttribute("href")).toBe("/login");
    // no shelf, no space names, and no search in the header
    await Promise.resolve();
    expect(screen.queryByRole("link", { name: "快思慢想" })).toBeNull();
    expect(screen.queryByRole("button", { name: /搜尋/ })).toBeNull();
    for (const list of [api.listSpaces, api.listGroups, api.listArticles, api.listFolders, api.listFeeds, api.listEbooks]) {
      expect(list).not.toHaveBeenCalled();
    }
  });
});

describe("SpacesPage side column", () => {
  const page = () => document.querySelector(".spaces-page")!.className;
  it("is the group index: hidden from the ribbon on a wide screen, over the page on a narrower one until a group is picked", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(min-width: 1024px)" }));
    Element.prototype.scrollIntoView = vi.fn();
    render(<SpacesPage />);
    await screen.findByRole("link", { name: "快思慢想" });
    expect(screen.getByRole("navigation", { name: "分組目錄" }).classList.contains("area-side")).toBe(true);
    act(() => { togglePageSide(); });
    expect(page()).toContain("side-hidden");
    act(() => { togglePageSide(); });
    expect(page()).not.toContain("side-hidden");
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    act(() => { togglePageSide(); });
    expect(page()).toContain("side-open");
    fireEvent.click(within(screen.getByRole("navigation", { name: "分組目錄" })).getByRole("button", { name: /^習慣/ }));
    expect(page()).not.toContain("side-open");
    // the page's own button opens it too; a new group is made over it, which stays for the group to be seen
    fireEvent.click(screen.getByRole("button", { name: "分組" }));
    expect(page()).toContain("side-open");
    fireEvent.click(within(screen.getByRole("navigation", { name: "分組目錄" })).getByRole("button", { name: "新增分組" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(page()).toContain("side-open");
  });

  it("has the index before the shelf has loaded, with 新增分組", () => {
    shelf.spaces = [];
    vi.mocked(api.listSpaces).mockReturnValueOnce(new Promise(() => {}));
    render(<SpacesPage />);
    expect(within(screen.getByRole("navigation", { name: "分組目錄" })).getByRole("button", { name: "新增分組" })).toBeTruthy();
  });
});

describe("SpacesPage without 最近", () => {
  it("starts with the groups, and reads nothing for the page but the spaces and the groups", async () => {
    const now = Date.now();
    shelf.spaces = [space("s1", "原子習慣", "g1", now - MINUTE), space("s2", "快思慢想")];
    shelf.articles = [article("a1", "讀書心得", undefined, now)];
    render(<SpacesPage />);
    await screen.findByRole("link", { name: "快思慢想" });
    expect(regions()).toEqual(["空的", "習慣", "未分組"]);
    expect(within(screen.getByRole("navigation", { name: "分組目錄" })).queryByRole("button", { name: "最近" })).toBeNull();
    for (const list of [api.listArticles, api.listFolders, api.listEbooks, api.listFeeds]) expect(list).not.toHaveBeenCalled();
  });
});

describe("SpacesPage covers", () => {
  it("say how long ago the space or its canvas changed", async () => {
    shelf.spaces = [space("s1", "原子習慣", "g1", Date.now() - 10 * MINUTE)];
    render(<SpacesPage />);
    expect(await within(await screen.findByRole("region", { name: "習慣" })).findByText("10 分鐘前更新")).toBeTruthy();
  });

  it("open the space's edit dialog from the ⋯ on the cover", async () => {
    render(<SpacesPage />);
    const more = await within(await screen.findByRole("region", { name: "習慣" })).findByRole("button", { name: "編輯「原子習慣」" });
    expect(more.closest(".board-tile")).toBeTruthy();
    fireEvent.click(more);
    expect((screen.getByRole("textbox", { name: "名稱" }) as HTMLInputElement).value).toBe("原子習慣");
  });
});

describe("SpacesPage groups", () => {
  it("gives the owner the index and the ungrouped section even without groups", async () => {
    shelf.groups = [];
    shelf.spaces = [space("s2", "快思慢想")];
    render(<SpacesPage />);
    await screen.findByRole("link", { name: "快思慢想" });
    expect(regions()).toEqual(["未分組"]);
    const index = screen.getByRole("navigation", { name: "分組目錄" });
    expect(within(index).getAllByRole("button").map((b) => b.textContent)).toEqual(["未分組1", "＋ 新增分組"]);
    expect(within(section("未分組")).getByRole("button", { name: "新增白板" })).toBeTruthy();
  });

  it("invites the owner to a first space on an empty shelf", async () => {
    shelf.groups = [];
    shelf.spaces = [];
    render(<SpacesPage />);
    expect(await screen.findByText("還沒有白板，建立第一個吧")).toBeTruthy();
    expect(within(section("未分組")).getByRole("button", { name: "新增白板" })).toBeTruthy();
    expect(regions()).toEqual(["未分組"]);
  });

  it("splits the shelf into groups by name, then the ungrouped", async () => {
    render(<SpacesPage />);
    await screen.findByRole("link", { name: "快思慢想" });
    expect(regions()).toEqual(["空的", "習慣", "未分組"]);
    expect(within(section("習慣")).getByRole("link", { name: "原子習慣" })).toBeTruthy();
    expect(within(section("未分組")).getByRole("link", { name: "快思慢想" })).toBeTruthy();
    expect(within(section("空的")).getByText("或拖曳白板到這裡")).toBeTruthy();
    // the ungrouped section has no group to edit, only the space's ⋯
    expect(within(section("未分組")).queryByRole("button", { name: "編輯" })).toBeNull();
    expect(within(section("未分組")).getByRole("button", { name: "編輯「快思慢想」" })).toBeTruthy();
  });

  it("collapses a section and remembers it", async () => {
    render(<SpacesPage />);
    const toggle = await within(await screen.findByRole("region", { name: "習慣" })).findByRole("button", { name: "習慣" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(within(section("習慣")).queryByRole("link", { name: "原子習慣" })).toBeNull();
    cleanup();
    render(<SpacesPage />);
    await screen.findByRole("link", { name: "快思慢想" });
    expect(screen.queryByRole("link", { name: "原子習慣" })).toBeNull();
  });

  it("adds no space from the header: the shelf's books are where spaces are added", async () => {
    render(<SpacesPage />);
    await screen.findByRole("link", { name: "快思慢想" });
    const header = document.querySelector<HTMLElement>(".site-header")!;
    expect(within(header).queryAllByRole("button", { name: /新增/ })).toEqual([]);
  });

  it("puts a dashed new-space book at the end of each open section", async () => {
    localStorage.setItem("think.shelf.collapsed", JSON.stringify(["g2"]));
    render(<SpacesPage />);
    await screen.findByRole("link", { name: "快思慢想" });
    const items = within(section("習慣")).getAllByRole("listitem");
    expect(within(items[items.length - 1]!).getByRole("button", { name: "新增白板到「習慣」" })).toBeTruthy();
    expect(within(section("未分組")).getByRole("button", { name: "新增白板" })).toBeTruthy();
    // folded: nothing of the section shows
    expect(within(section("空的")).queryByRole("button", { name: /新增白板/ })).toBeNull();
  });

  it("opens the new-space dialog for the section's group", async () => {
    render(<SpacesPage />);
    await screen.findByRole("link", { name: "快思慢想" });
    fireEvent.click(within(section("習慣")).getByRole("button", { name: "新增白板到「習慣」" }));
    expect(screen.getByRole("dialog", { name: "新增白板到「習慣」" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    fireEvent.click(within(section("未分組")).getByRole("button", { name: "新增白板" }));
    expect(screen.getByRole("dialog", { name: "新增白板" })).toBeTruthy();
  });

  it("opens the group dialogs from the index and the section", async () => {
    render(<SpacesPage />);
    await screen.findByRole("link", { name: "快思慢想" });
    const index = screen.getByRole("navigation", { name: "分組目錄" });
    fireEvent.click(within(index).getByRole("button", { name: "新增分組" }));
    expect(screen.getByRole("dialog", { name: "新增分組" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    fireEvent.click(within(section("習慣")).getAllByRole("button", { name: "編輯" })[0]!);
    expect((screen.getByRole("textbox", { name: "名稱" }) as HTMLInputElement).value).toBe("習慣");
  });

  it("offers only 編輯 on the shelf; deleting a group is in its edit dialog", async () => {
    shelf.deleteGroup.mockResolvedValue(undefined);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<SpacesPage />);
    await screen.findByRole("link", { name: "快思慢想" });
    expect(screen.queryAllByRole("button", { name: "刪除" })).toEqual([]);
    fireEvent.click(within(section("習慣")).getAllByRole("button", { name: "編輯" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "刪除分組" }));
    await waitFor(() => expect(shelf.deleteGroup).toHaveBeenCalledWith("g1"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("offers 刪除白板 in a space's edit dialog", async () => {
    render(<SpacesPage />);
    await screen.findByRole("link", { name: "快思慢想" });
    fireEvent.click(within(section("未分組")).getByRole("button", { name: "編輯「快思慢想」" }));
    expect(within(screen.getByRole("dialog", { name: "編輯白板" })).getByRole("button", { name: "刪除白板" })).toBeTruthy();
  });

  describe("group index", () => {
    const index = () => screen.getByRole("navigation", { name: "分組目錄" });

    it("lists every section with its count, then 新增分組", async () => {
      render(<SpacesPage />);
      await screen.findByRole("link", { name: "快思慢想" });
      expect(within(index()).getAllByRole("button").map((b) => b.textContent)).toEqual(["空的0", "習慣1", "未分組1", "＋ 新增分組"]);
    });

    it("scrolls to the section, opening it first when folded", async () => {
      const scrolled: Element[] = [];
      Element.prototype.scrollIntoView = vi.fn(function (this: Element) { scrolled.push(this); });
      localStorage.setItem("think.shelf.collapsed", JSON.stringify(["g1"]));
      render(<SpacesPage />);
      await screen.findByRole("link", { name: "快思慢想" });
      expect(within(section("習慣")).queryByRole("link", { name: "原子習慣" })).toBeNull();
      fireEvent.click(within(index()).getByRole("button", { name: /習慣/ }));
      await waitFor(() => expect(scrolled).toEqual([section("習慣")]));
      // the keyboard goes on from the section's title
      expect(document.activeElement).toBe(within(section("習慣")).getByRole("button", { name: /^習慣/ }));
      expect(within(section("習慣")).getByRole("link", { name: "原子習慣" })).toBeTruthy();
      expect(JSON.parse(localStorage.getItem("think.shelf.collapsed")!)).toEqual([]);
    });
  });

  describe("dragging a book", () => {
    const transfer = () => ({ data: {} as Record<string, string>, types: [] as string[], effectAllowed: "", dropEffect: "",
      setData(type: string, v: string) { this.data[type] = v; this.types.push(type); }, getData(type: string) { return this.data[type] ?? ""; },
      setDragImage() {} });
    const drag = (bookName: string, target: string) => {
      const dataTransfer = transfer();
      fireEvent.dragStart(screen.getByRole("link", { name: bookName }), { dataTransfer });
      fireEvent.dragOver(section(target), { dataTransfer });
      return { dataTransfer, drop: () => { fireEvent.drop(section(target), { dataTransfer }); fireEvent.dragEnd(screen.getByRole("link", { name: bookName }), { dataTransfer }); } };
    };

    it("moves the book into the group it is dropped on", async () => {
      shelf.update.mockResolvedValue(space("s2", "快思慢想", "g2"));
      render(<SpacesPage />);
      await screen.findByRole("link", { name: "快思慢想" });
      const d = drag("快思慢想", "空的");
      expect(section("空的").classList.contains("drop-target")).toBe(true);
      d.drop();
      expect(section("空的").classList.contains("drop-target")).toBe(false);
      // shown in its new place at once, before the server answers
      expect(within(section("空的")).getByRole("link", { name: "快思慢想" })).toBeTruthy();
      await waitFor(() => expect(shelf.update).toHaveBeenCalledWith("s2", { groupId: "g2" }));
    });

    it("takes the book out of its group when dropped on the ungrouped", async () => {
      shelf.update.mockResolvedValue(space("s1", "原子習慣"));
      render(<SpacesPage />);
      await screen.findByRole("link", { name: "原子習慣" });
      drag("原子習慣", "未分組").drop();
      await waitFor(() => expect(shelf.update).toHaveBeenCalledWith("s1", { groupId: null }));
    });

    it("puts the book back and says so when the server refuses the move", async () => {
      shelf.update.mockRejectedValue(new Error("down"));
      const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
      render(<SpacesPage />);
      await screen.findByRole("link", { name: "快思慢想" });
      drag("快思慢想", "空的").drop();
      await waitFor(() => expect(alert).toHaveBeenCalledWith("無法把「快思慢想」移到「空的」，請再試一次"));
      await waitFor(() => expect(within(section("未分組")).getByRole("link", { name: "快思慢想" })).toBeTruthy());
    });

    it("does nothing when dropped where it already is", async () => {
      render(<SpacesPage />);
      await screen.findByRole("link", { name: "原子習慣" });
      const d = drag("原子習慣", "習慣");
      expect(section("習慣").classList.contains("drop-target")).toBe(false);
      d.drop();
      expect(shelf.update).not.toHaveBeenCalled();
    });
  });
});

describe("SpacesPage opened again", () => {
  it("shows the boards it had at once, then what the server has now", async () => {
    render(<SpacesPage />);
    await screen.findByRole("link", { name: /快思慢想/ });
    cleanup();
    let answer!: (s: SpaceListItem[]) => void;
    vi.mocked(api.listSpaces).mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    render(<SpacesPage />);
    expect(screen.getByRole("link", { name: /快思慢想/ })).toBeTruthy();
    await act(async () => answer([space("s3", "新的")]));
    expect(screen.getByRole("link", { name: /新的/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /快思慢想/ })).toBeNull();
  });
});
