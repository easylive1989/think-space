import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SearchDialog } from "../src/search/SearchDialog";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { SiteHeader } from "../src/pages/SiteHeader";
import { SiteSearch } from "../src/shell/SiteSearch";
import { closeSiteSearch, onSearchRequest, openSearch, searchHrefQuery } from "../src/shell/search-event";

const searchApi = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, search: searchApi.fn } };
});
const auth = vi.hoisted(() => ({ owner: true }));
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: auth.owner, loading: false, logout: vi.fn() }) }));

const noRelations = { mentions: [], mentionedBy: [], arrows: [] };
const hit = (id: string, label: string) => ({
  element: { status: "ok", id, spaceId: "sa", spaceName: "書 A", kind: "sticky", label },
  snippet: { text: label, highlights: [] }, relations: noRelations,
});
const RESULT = { query: "認知", spaces: [{ id: "sb", name: "認知心理學" }], elements: [hit("c1", "認知偏誤"), hit("c2", "認知負荷")] };

// jsdom does not lay out, so it has no scrollIntoView
Element.prototype.scrollIntoView = () => {};

afterEach(() => { cleanup(); searchApi.fn.mockReset(); auth.owner = true; act(() => closeSiteSearch()); });

async function typeAndWait(q: string) {
  fireEvent.change(screen.getByRole("searchbox", { name: "搜尋" }), { target: { value: q } });
  await waitFor(() => expect(screen.getAllByRole("link", { name: "認知偏誤" }).length).toBeGreaterThan(0));
}

describe("SearchDialog", () => {
  it("opens focused on its box and steps through results with the arrow keys", async () => {
    searchApi.fn.mockResolvedValue(RESULT);
    const onOpen = vi.fn(), onClose = vi.fn();
    render(<SearchDialog onClose={onClose} onOpen={onOpen} />);
    const box = screen.getByRole("searchbox", { name: "搜尋" });
    expect(document.activeElement).toBe(box);
    await typeAndWait("認知");
    // the space comes first, then the cards
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onClose).toHaveBeenCalled();
    expect(onOpen).toHaveBeenCalledWith({ cardId: "c2" });
  });

  it("opens a clicked result through onOpen instead of following the link", async () => {
    searchApi.fn.mockResolvedValue(RESULT);
    const onOpen = vi.fn();
    render(<SearchDialog onClose={() => {}} onOpen={onOpen} />);
    await typeAndWait("認知");
    const space = screen.getByRole("link", { name: "認知心理學" });
    expect(space.getAttribute("href")).toBe("/s/sb");
    fireEvent.click(space);
    expect(onOpen).toHaveBeenCalledWith({ spaceId: "sb" });
  });

  it("is a modal dialog that closes on Escape, a press outside the box or its close button, and remembers the last query", async () => {
    searchApi.fn.mockResolvedValue(RESULT);
    const onClose = vi.fn();
    const { unmount } = render(<SearchDialog onClose={onClose} onOpen={() => {}} />);
    const dialog = screen.getByRole("dialog", { name: "搜尋" }) as HTMLDialogElement;
    expect([dialog.tagName, dialog.open]).toEqual(["DIALOG", true]);
    await typeAndWait("認知");
    fireEvent.keyDown(screen.getByRole("searchbox", { name: "搜尋" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    // a press on the backdrop lands on the dialog itself; one inside the box does not close it
    fireEvent.mouseDown(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.mouseDown(screen.getByRole("searchbox", { name: "搜尋" }));
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "關閉搜尋" }));
    expect(onClose).toHaveBeenCalledTimes(3);
    unmount();
    render(<SearchDialog onClose={() => {}} onOpen={() => {}} />);
    expect((screen.getByRole("searchbox", { name: "搜尋" }) as HTMLInputElement).value).toBe("認知");
  });

  it("keeps keys from reaching the page underneath", () => {
    const pageKeys = vi.fn();
    document.addEventListener("keydown", pageKeys);
    render(<SearchDialog onClose={() => {}} onOpen={() => {}} />);
    fireEvent.keyDown(screen.getByRole("searchbox", { name: "搜尋" }), { key: "Delete" });
    document.removeEventListener("keydown", pageKeys);
    expect(pageKeys).not.toHaveBeenCalled();
  });
});

describe("SearchDialog inside a space", () => {
  const shared = {
    ...hit("c1", "共用的卡"),
    element: { ...hit("c1", "共用的卡").element, placements: [
      { id: "c1", spaceId: "sa", spaceName: "書 A" }, { id: "c9", spaceId: "here", spaceName: "這本書" },
    ] },
  };
  const elsewhere = hit("c2", "別本書的卡");
  const frame = { ...hit("f1", "一個框"), element: { ...hit("f1", "一個框").element, kind: "frame" } };
  const RESULT_HERE = { query: "卡", spaces: [], elements: [shared, elsewhere, frame] };

  async function open(props: Partial<Parameters<typeof SearchDialog>[0]> = {}) {
    searchApi.fn.mockResolvedValue(RESULT_HERE);
    const onOpen = vi.fn(), onClose = vi.fn(), onAddHere = vi.fn();
    render(<SearchDialog onClose={onClose} onOpen={onOpen} here="here" onAddHere={onAddHere} {...props} />);
    fireEvent.change(screen.getByRole("searchbox", { name: "搜尋" }), { target: { value: "卡" } });
    await waitFor(() => expect(screen.getAllByRole("link", { name: "共用的卡" }).length).toBeGreaterThan(0));
    return { onOpen, onClose, onAddHere };
  }

  it("lists every space a shared card is in", async () => {
    await open();
    expect(screen.getByText("書 A、這本書")).toBeTruthy();
  });

  it("offers to add a card from another space, and says when it is here already", async () => {
    const { onAddHere, onClose } = await open();
    const already = screen.getByRole("button", { name: "已在此白板" }) as HTMLButtonElement;
    expect(already.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "加到這個白板" }));
    expect(onAddHere).toHaveBeenCalledWith(elsewhere.element);
    expect(onClose).toHaveBeenCalled();
    // one button per card: none for a frame
    expect(screen.getAllByRole("button", { name: /白板$/ })).toHaveLength(2);
  });

  it("offers nothing without a space to add to", async () => {
    await open({ here: undefined, onAddHere: undefined });
    expect(screen.queryByRole("button", { name: "加到這個白板" })).toBeNull();
    expect(screen.queryByRole("button", { name: "已在此白板" })).toBeNull();
  });

  it("offers to add another space as a board card (白板卡), says when this space has one, and offers nothing for itself", async () => {
    searchApi.fn.mockResolvedValue({ query: "書", spaces: [{ id: "here", name: "這本書" }, { id: "sb", name: "那本書" }, { id: "sc", name: "放過的書" }], elements: [] });
    const onClose = vi.fn(), onAddBoard = vi.fn();
    render(<SearchDialog onClose={onClose} onOpen={vi.fn()} here="here" onAddHere={vi.fn()} onAddBoard={onAddBoard} boardsHere={new Set(["sc"])} />);
    fireEvent.change(screen.getByRole("searchbox", { name: "搜尋" }), { target: { value: "書" } });
    await waitFor(() => expect(screen.getByRole("link", { name: "那本書" })).toBeTruthy());
    const rows = screen.getByRole("heading", { name: "白板" }).parentElement!.querySelectorAll("li");
    expect(within(rows[0] as HTMLElement).queryByRole("button")).toBeNull();
    expect((within(rows[2] as HTMLElement).getByRole("button", { name: "已在此白板" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(rows[1] as HTMLElement).getByRole("button", { name: "加到這個白板" }));
    expect(onAddBoard).toHaveBeenCalledWith("sb");
    expect(onClose).toHaveBeenCalled();
  });

  it("offers to add a highlight to this space, and says when it is here already; arrow keys step to it before cards", async () => {
    const highlight = (id: string, spaceId: string) => ({
      highlight: { status: "ok", id, kind: "highlight", label: `畫線${id}`, color: "blue", quote: "卡", placements: [{ id: `e${id}`, spaceId, spaceName: spaceId }] },
      snippet: { text: "卡", highlights: [] },
    });
    searchApi.fn.mockResolvedValue({ ...RESULT_HERE, highlights: [highlight("h1", "here"), highlight("h2", "sa")] });
    const onOpen = vi.fn(), onClose = vi.fn(), onAddHighlight = vi.fn();
    render(<SearchDialog onClose={onClose} onOpen={onOpen} here="here" onAddHere={vi.fn()} onAddHighlight={onAddHighlight} />);
    fireEvent.change(screen.getByRole("searchbox", { name: "搜尋" }), { target: { value: "卡" } });
    await waitFor(() => expect(screen.getByRole("heading", { name: "畫線" })).toBeTruthy());
    const rows = screen.getByRole("heading", { name: "畫線" }).parentElement!.querySelectorAll("li");
    expect((within(rows[0] as HTMLElement).getByRole("button", { name: "已在此白板" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(rows[1] as HTMLElement).getByRole("button", { name: "加到這個白板" }));
    expect(onAddHighlight).toHaveBeenCalledWith(expect.objectContaining({ id: "h2" }));
    expect(onClose).toHaveBeenCalled();
    // the first result is a highlight, whose card here is what it opens to
    fireEvent.keyDown(screen.getByRole("searchbox", { name: "搜尋" }), { key: "Enter" });
    expect(onOpen).toHaveBeenLastCalledWith({ spaceId: "here", elementId: "eh1" });
  });

  it("opens a shared card's copy in this space", async () => {
    const { onOpen } = await open();
    fireEvent.click(screen.getAllByRole("link", { name: "共用的卡" })[0]!);
    expect(onOpen).toHaveBeenCalledWith({ spaceId: "here", elementId: "c9" });
    fireEvent.keyDown(screen.getByRole("searchbox", { name: "搜尋" }), { key: "Enter" });
    expect(onOpen).toHaveBeenLastCalledWith({ spaceId: "here", elementId: "c9" });
  });
});

function siteAt(path: string) {
  const at = memoryLocation({ path, record: true });
  render(<Router hook={at.hook} searchHook={at.searchHook}><SiteSearch /></Router>);
  return at;
}

describe("the site's search box", () => {
  it("opens from the ribbon's or the phone header's 搜尋 and from Ctrl+K, over the page", () => {
    const at = siteAt("/cards");
    expect(screen.queryByRole("dialog", { name: "搜尋" })).toBeNull();
    act(() => openSearch());
    expect(screen.getByRole("dialog", { name: "搜尋" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("searchbox", { name: "搜尋" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "搜尋" })).toBeNull();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.getByRole("dialog", { name: "搜尋" })).toBeTruthy();
    expect(at.history.at(-1)).toBe("/cards");
  });

  it("leaves Ctrl+K to a canvas and an open book, and the request to a page with a box of its own", () => {
    siteAt("/s/abc");
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.queryByRole("dialog", { name: "搜尋" })).toBeNull();
    const own = vi.fn();
    const stop = onSearchRequest(own);
    act(() => openSearch());
    stop();
    expect(own).toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "搜尋" })).toBeNull();
  });

  it("goes where a result leads, and a result that is a search shows it in the box", async () => {
    searchApi.fn.mockResolvedValue(RESULT);
    const at = siteAt("/inbox");
    act(() => openSearch("認知"));
    expect((screen.getByRole("searchbox", { name: "搜尋" }) as HTMLInputElement).value).toBe("認知");
    await waitFor(() => expect(screen.getAllByRole("link", { name: "認知偏誤" }).length).toBeGreaterThan(0));
    act(() => openSearch("負荷"));
    expect((screen.getByRole("searchbox", { name: "搜尋" }) as HTMLInputElement).value).toBe("負荷");
    await waitFor(() => expect(screen.getAllByRole("link", { name: "認知負荷" }).length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByRole("link", { name: "認知負荷" })[0]!);
    expect(at.history.at(-1)).toBe("/cards?card=c2");
    expect(screen.queryByRole("dialog", { name: "搜尋" })).toBeNull();
  });

  it("reads a search given as an address", () => {
    expect(searchHrefQuery(`/search?q=${encodeURIComponent("習慣")}`)).toBe("習慣");
    expect(searchHrefQuery("/search")).toBe("");
    expect(searchHrefQuery("/s/abc?q=x")).toBeNull();
  });
});

describe("what the search says it searches", () => {
  it("is said in the box", () => {
    siteAt("/inbox");
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const box = screen.getByRole("searchbox", { name: "搜尋" });
    // the box opens with the last search; an empty one says what it searches
    fireEvent.change(box, { target: { value: "" } });
    expect(box.getAttribute("placeholder")).toBe("搜尋白板、卡片、文章、書與畫線…");
    expect(screen.getByText("輸入關鍵字，搜尋白板名稱、卡片、文章、書名與畫線")).toBeTruthy();
  });

  it("is not offered to visitors: their header has no search", () => {
    auth.owner = false;
    render(<SiteHeader />);
    expect(screen.queryByRole("button", { name: /搜尋/ })).toBeNull();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.queryByRole("dialog", { name: "搜尋" })).toBeNull();
    expect(screen.getByRole("link", { name: "登入" })).toBeTruthy();
  });
});
