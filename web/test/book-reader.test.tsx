import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Route, Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import type { EbookRecord, HighlightItem, HighlightRecord } from "@think/shared";
import type { FormatReaderProps, ReaderControl } from "../src/books/reader-types";

const auth = vi.hoisted(() => ({ owner: true }));
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: auth.owner, loading: false, logout: vi.fn() }) }));
const mocks = vi.hoisted(() => ({
  getEbook: vi.fn(), ebookRelations: vi.fn(), recordProgress: vi.fn(), getHighlight: vi.fn(), listSpaces: vi.fn(), listHighlights: vi.fn(),
  createHighlight: vi.fn(), editHighlight: vi.fn(), deleteHighlight: vi.fn(), placeHighlight: vi.fn(),
}));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, ...mocks } };
});
// pdf.js does not run here: the reader is a stand-in that hands the frame its controls and lets the test speak for it
const reader = vi.hoisted(() => ({ props: null as FormatReaderProps | null, control: null as ReaderControl | null, renders: 0 }));
vi.mock("../src/books/PdfReader", () => ({
  default: (props: FormatReaderProps) => {
    reader.renders++;
    reader.props = props;
    props.control.current = reader.control;
    return <div data-testid="pdf" />;
  },
}));

vi.mock("../src/books/EpubReader", () => ({
  default: (props: FormatReaderProps) => {
    reader.props = props;
    props.control.current = reader.control;
    return <div data-testid="epub" />;
  },
}));

import { ApiError } from "../src/api/client";
import { EbookReaderPage } from "../src/books/EbookReader";

const book = (extra: Partial<EbookRecord> = {}): EbookRecord =>
  ({ id: "b1", title: "快思慢想", format: "pdf", bytes: 1, sha256: "x", version: 1, createdAt: 0, updatedAt: 0, ...extra });
const mentioned = { status: "ok", id: "c1", kind: "sticky", label: "一張便利貼", spaceId: "s1", spaceName: "讀書會" };
const highlight = (id: string, extra: Partial<HighlightRecord> = {}): HighlightItem => ({
  highlight: {
    id, quote: "系統一", color: "yellow", doc: { kind: "book", id: "b1" }, locator: { kind: "pdf", page: 4 }, where: "p.4",
    version: 1, createdAt: 1, updatedAt: 1, ...extra,
  },
  label: "快思慢想 p.4", doc: { kind: "book", id: "b1", title: "快思慢想", format: "pdf" }, placements: [],
});

function open(path = "/books/b1") {
  const at = memoryLocation({ path, record: true });
  const view = render(<Router hook={at.hook} searchHook={at.searchHook}><Route path="/books/:bookId">{(params) => <EbookReaderPage params={params} />}</Route></Router>);
  return { at, view };
}
const events = () => reader.props!.events;
const ready = async () => {
  await screen.findByTestId("pdf");
  act(() => events().onReady({ toc: [{ label: "第一章", target: "d1", children: [{ label: "第一節", target: "d2", children: [] }] }], pages: 12 }));
};

beforeEach(() => {
  // which columns are open is kept on the device: each test starts with none
  localStorage.clear();
  auth.owner = true;
  reader.props = null;
  reader.control = {
    goTo: vi.fn(), find: vi.fn(), closeFind: vi.fn(), goToPage: vi.fn(), zoom: vi.fn(), scrollBy: vi.fn(), show: vi.fn(), unselect: vi.fn(),
  };
  mocks.getEbook.mockResolvedValue(book());
  mocks.ebookRelations.mockResolvedValue({ book: {}, mentionedBy: [mentioned] });
  mocks.recordProgress.mockResolvedValue(undefined);
  mocks.listHighlights.mockResolvedValue([]);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); delete (window as { matchMedia?: unknown }).matchMedia; });

describe("BookReader", () => {
  it("is the owner's alone: a visitor is told so, and nothing is asked of the server", () => {
    auth.owner = false;
    open();
    expect(screen.getByText(/書庫只有擁有者能使用/)).toBeTruthy();
    expect(mocks.getEbook).not.toHaveBeenCalled();
  });

  it("says when the book is gone, and when it cannot be opened", async () => {
    mocks.getEbook.mockRejectedValueOnce(new ApiError(404, "not_found", null));
    open();
    expect(await screen.findByText("找不到這本書，可能已經刪除。")).toBeTruthy();
    cleanup();
    open();
    await screen.findByTestId("pdf");
    act(() => events().onFailed());
    expect(screen.getByText("這本書打不開，請稍後再試。")).toBeTruthy();
  });

  it("shows the title, the page in view of how many, and goes to a page by its number", async () => {
    open();
    expect(await screen.findByRole("heading", { level: 1, name: "快思慢想" })).toBeTruthy();
    expect(reader.props!.book.id).toBe("b1");
    await ready();
    const box = screen.getByLabelText("頁碼") as HTMLInputElement;
    expect(box.value).toBe("1");
    expect(screen.getByText("/ 12")).toBeTruthy();
    act(() => events().onLocation({ locator: { kind: "pdf", page: 5, offset: 0.5 }, fraction: 0.375, page: 5, pages: 12 }));
    expect(box.value).toBe("5");
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "9" } });
    fireEvent.submit(box.form!);
    expect(reader.control!.goToPage).toHaveBeenCalledWith(9);
    // not a page: nothing happens
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "九" } });
    fireEvent.submit(box.form!);
    expect(reader.control!.goToPage).toHaveBeenCalledTimes(1);
  });

  it("zooms a step at a time, and shows the zoom", async () => {
    open();
    await ready();
    act(() => events().onScale!(125));
    expect(screen.getByText("125%")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "放大" }));
    fireEvent.click(screen.getByRole("button", { name: "縮小" }));
    expect(vi.mocked(reader.control!.zoom!).mock.calls).toEqual([[1], [-1]]);
  });

  it("searches in the book: as you type, Enter for the next, Shift+Enter for the one before, Escape to stop", async () => {
    open();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "書內搜尋" }));
    const box = screen.getByRole("searchbox", { name: "在書裡搜尋" });
    fireEvent.change(box, { target: { value: "偏誤" } });
    expect(reader.control!.find).toHaveBeenLastCalledWith("偏誤", { again: false, previous: false });
    act(() => events().onFind({ current: 0, total: 0, searching: true }));
    expect(screen.getByRole("status").textContent).toBe("搜尋中…");
    act(() => events().onFind({ current: 2, total: 5, searching: false }));
    expect(screen.getByRole("status").textContent).toBe("2 / 5");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(reader.control!.find).toHaveBeenLastCalledWith("偏誤", { again: true, previous: false });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(reader.control!.find).toHaveBeenLastCalledWith("偏誤", { again: true, previous: true });
    act(() => events().onFind({ current: 0, total: 0, searching: false }));
    expect(screen.getByRole("status").textContent).toBe("找不到");
    fireEvent.keyDown(box, { key: "Escape" });
    expect(reader.control!.closeFind).toHaveBeenCalled();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("opens search in the book with Ctrl+F, and the site's search with Ctrl+K", async () => {
    open();
    await ready();
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(screen.getByRole("searchbox", { name: "在書裡搜尋" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("has the table of contents and what mentions the book beside it", async () => {
    const { at } = open();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "目錄" }));
    const toc = screen.getByRole("complementary", { name: "目錄" });
    fireEvent.click(within(toc).getByRole("button", { name: "第一節" }));
    expect(reader.control!.goTo).toHaveBeenCalledWith({ label: "第一節", target: "d2", children: [] });
    // the column stays beside the book on a wide screen
    expect(screen.getByRole("complementary", { name: "目錄" })).toBeTruthy();
    // beside the title, how many places mention it: it opens 被提到 at the right, the contents staying at the left
    fireEvent.click(screen.getByRole("button", { name: "被 1 個地方提到" }));
    const side = screen.getByRole("complementary", { name: "被提到與畫線" });
    expect(within(side).getByRole("tab", { name: "被提到 1" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("complementary", { name: "目錄" })).toBeTruthy();
    fireEvent.click(within(side).getByRole("button", { name: "一張便利貼" }));
    expect(at.history!.at(-1)).toBe("/cards?card=c1");
  });

  it("says when a book has no table of contents", async () => {
    open();
    await screen.findByTestId("pdf");
    act(() => events().onReady({ toc: [], pages: 3 }));
    fireEvent.click(screen.getByRole("button", { name: "目錄" }));
    expect(screen.getByText("這本書沒有目錄")).toBeTruthy();
  });

  it("keeps where the book is read when it is left", async () => {
    const { view } = open();
    await ready();
    act(() => events().onLocation({ locator: { kind: "pdf", page: 3 }, fraction: 0.1667, page: 3, pages: 12 }));
    expect(mocks.recordProgress).not.toHaveBeenCalled();
    view.unmount();
    expect(mocks.recordProgress).toHaveBeenCalledWith("b1", { locator: { kind: "pdf", page: 3 }, fraction: 0.1667 }, { keepalive: true });
  });

  it("sends where the book is read as the page is hidden", async () => {
    open();
    await ready();
    act(() => events().onLocation({ locator: { kind: "pdf", page: 4, offset: 0.2 }, fraction: 0.2667, page: 4, pages: 12 }));
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    state.mockRestore();
    expect(mocks.recordProgress).toHaveBeenCalledWith("b1", { locator: { kind: "pdf", page: 4, offset: 0.2 }, fraction: 0.2667 }, { keepalive: true });
  });

  it("leaves where the book is read as it was, for a look at a passage from a quote card; reading on from it is kept", async () => {
    mocks.getHighlight.mockResolvedValue(highlight("p1"));
    const { view } = open("/books/b1?at=p1");
    await ready();
    act(() => events().onLocation({ locator: { kind: "pdf", page: 4, offset: 0.25 }, fraction: 0.2708, page: 4, pages: 12, atHighlight: true }));
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    state.mockRestore();
    expect(mocks.recordProgress).not.toHaveBeenCalled();
    // on to the next page: kept, and from then on, back at the passage too
    act(() => events().onLocation({ locator: { kind: "pdf", page: 5 }, fraction: 0.3333, page: 5, pages: 12, atHighlight: false }));
    act(() => events().onLocation({ locator: { kind: "pdf", page: 4 }, fraction: 0.25, page: 4, pages: 12, atHighlight: true }));
    view.unmount();
    expect(mocks.recordProgress).toHaveBeenCalledTimes(1);
    expect(mocks.recordProgress).toHaveBeenCalledWith("b1", { locator: { kind: "pdf", page: 4 }, fraction: 0.25 }, { keepalive: true });
  });

  it("is not drawn again as a PDF scrolls within its page", async () => {
    open();
    await ready();
    act(() => events().onLocation({ locator: { kind: "pdf", page: 5, offset: 0.5 }, fraction: 0.375, page: 5, pages: 12 }));
    const before = reader.renders;
    act(() => events().onLocation({ locator: { kind: "pdf", page: 5, offset: 0.51 }, fraction: 0.3758, page: 5, pages: 12 }));
    act(() => events().onLocation({ locator: { kind: "pdf", page: 5, offset: 0.52 }, fraction: 0.3767, page: 5, pages: 12 }));
    expect(reader.renders).toBe(before);
  });

  it("highlights a long selection as much as a highlight keeps (2000 characters)", async () => {
    mocks.createHighlight.mockResolvedValue(highlight("h1"));
    open();
    await ready();
    act(() => events().onSelect({ quote: "字".repeat(25_000), locator: { kind: "pdf", page: 4 }, where: "p.4", button: { top: 300, left: 400 } }));
    fireEvent.click(within(screen.getByRole("toolbar", { name: "畫線" })).getByRole("button", { name: "黃" }));
    await waitFor(() => expect(mocks.createHighlight).toHaveBeenCalled());
    expect(mocks.createHighlight.mock.calls[0]![0].quote).toBe("字".repeat(2000));
  });

  it("on a phone, a tap in the middle shows or hides the bar, and the side column is a drawer", async () => {
    window.matchMedia = ((query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    open();
    await ready();
    expect(reader.props!.phone).toBe(true);
    act(() => events().onTap());
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    act(() => events().onTap());
    expect(screen.getByRole("heading", { level: 1, name: "快思慢想" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "目錄" }));
    fireEvent.click(screen.getByRole("button", { name: "第一章" }));
    expect(reader.control!.goTo).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("complementary")).toBeNull());
  });

  it("highlights selected text in a colour, drawn in the book, and listed beside it", async () => {
    const made = highlight("h1", { quote: "系統一快速直覺", color: "green", locator: { kind: "pdf", page: 4, offset: 0.25 } });
    mocks.createHighlight.mockResolvedValue(made);
    open();
    await ready();
    expect(reader.props!.highlights).toEqual([]);
    const selected = { quote: "系統一快速直覺", locator: { kind: "pdf" as const, page: 4, offset: 0.25 }, where: "p.4", button: { top: 300, left: 400 } };
    act(() => events().onSelect(selected));
    const menu = screen.getByRole("toolbar", { name: "畫線" });
    expect(menu.style.top).toBe("300px");
    act(() => events().onSelect(null));
    expect(screen.queryByRole("toolbar")).toBeNull();
    act(() => events().onSelect(selected));
    fireEvent.click(within(screen.getByRole("toolbar", { name: "畫線" })).getByRole("button", { name: "綠" }));
    expect(mocks.createHighlight).toHaveBeenCalledWith({
      quote: "系統一快速直覺", color: "green", doc: { kind: "book", id: "b1" }, locator: { kind: "pdf", page: 4, offset: 0.25 }, where: "p.4",
    });
    expect(reader.control!.unselect).toHaveBeenCalled();
    expect(screen.queryByRole("toolbar")).toBeNull();
    await waitFor(() => expect(reader.props!.highlights).toEqual([made.highlight]));
    fireEvent.click(screen.getByRole("button", { name: "被提到與畫線" }));
    const side = screen.getByRole("complementary", { name: "被提到與畫線" });
    fireEvent.click(within(side).getByRole("tab", { name: "畫線 1" }));
    fireEvent.click(within(side).getByRole("button", { name: "系統一快速直覺" }));
    expect(reader.control!.show).toHaveBeenCalledWith(made.highlight);
  });

  it("sends selected text to a space, made a highlight of the book as it is sent", async () => {
    mocks.listSpaces.mockResolvedValue([{ id: "s1", name: "讀書會", revision: 1, createdAt: 1, updatedAt: 1 }]);
    const made = highlight("h1", { quote: "系統一快速直覺" });
    mocks.createHighlight.mockResolvedValue(made);
    mocks.placeHighlight.mockResolvedValue({ element: {}, revision: 2 });
    mocks.getHighlight.mockResolvedValue({ ...made, placements: [{ id: "e1", spaceId: "s1", spaceName: "讀書會" }] });
    open();
    await ready();
    act(() => events().onSelect({ quote: "系統一快速直覺", locator: { kind: "pdf", page: 4, offset: 0.25 }, where: "p.4", button: { top: 300, left: 400 } }));
    fireEvent.click(within(screen.getByRole("toolbar", { name: "畫線" })).getByRole("button", { name: "送到…" }));
    const dialog = screen.getByRole("dialog", { name: "送到" });
    expect(within(dialog).getByText("系統一快速直覺")).toBeTruthy();
    await within(dialog).findByRole("option", { name: "讀書會" });
    fireEvent.click(within(dialog).getByRole("button", { name: "送出" }));
    await within(dialog).findByRole("status");
    expect(mocks.createHighlight).toHaveBeenCalledWith({
      quote: "系統一快速直覺", color: "yellow", doc: { kind: "book", id: "b1" }, locator: { kind: "pdf", page: 4, offset: 0.25 }, where: "p.4",
    });
    expect(mocks.placeHighlight).toHaveBeenCalledWith("s1", "h1");
    // what mentions the book is read again: it now has the card; and the highlight, now in a space
    await waitFor(() => expect(mocks.ebookRelations).toHaveBeenCalledTimes(2));
    expect(mocks.getHighlight).toHaveBeenCalledWith("h1");
  });

  it("changes, sends or deletes a highlight tapped in the book", async () => {
    const drawn = highlight("h1", { color: "blue" });
    drawn.placements = [{ id: "e1", spaceId: "s1", spaceName: "讀書會" }];
    mocks.listHighlights.mockResolvedValue([drawn]);
    mocks.editHighlight.mockResolvedValue({ ...drawn, highlight: { ...drawn.highlight, color: "pink", version: 2 } });
    mocks.deleteHighlight.mockResolvedValue({ removed: [{ spaceId: "s1", elementId: "e1", revision: 4 }] });
    open();
    await ready();
    await waitFor(() => expect(reader.props!.highlights).toHaveLength(1));
    act(() => events().onHighlight!("h1", { top: 200, left: 300 }));
    const menu = screen.getByRole("toolbar", { name: "這段畫線" });
    expect(within(menu).getByRole("button", { name: "藍" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(menu).getByRole("button", { name: "粉紅" }));
    expect(mocks.editHighlight).toHaveBeenCalledWith("h1", { base: 1, color: "pink" });
    await waitFor(() => expect(reader.props!.highlights[0]!.color).toBe("pink"));
    // moving on puts the menu away
    act(() => events().onHighlight!("h1", { top: 200, left: 300 }));
    act(() => events().onLocation({ locator: { kind: "pdf", page: 5 }, fraction: 0.4, page: 5, pages: 12 }));
    expect(screen.queryByRole("toolbar")).toBeNull();
    act(() => events().onHighlight!("h1", { top: 200, left: 300 }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(within(screen.getByRole("toolbar", { name: "這段畫線" })).getByRole("button", { name: "刪除" }));
    expect(confirm.mock.calls[0]![0]).toContain("讀書會");
    await waitFor(() => expect(reader.props!.highlights).toEqual([]));
    expect(mocks.deleteHighlight).toHaveBeenCalledWith("h1");
    await waitFor(() => expect(mocks.ebookRelations).toHaveBeenCalledTimes(2));
    confirm.mockRestore();
  });

  it("opens at the highlight asked for, marked, and only once the highlight is known", async () => {
    let found!: (p: unknown) => void;
    mocks.getHighlight.mockReturnValue(new Promise((ok) => { found = ok; }));
    open("/books/b1?at=p1");
    await screen.findByRole("heading", { level: 1, name: "快思慢想" });
    expect(screen.queryByTestId("pdf")).toBeNull();
    await act(async () => found(highlight("p1", { locator: { kind: "pdf", page: 4, offset: 0.25 } })));
    await screen.findByTestId("pdf");
    expect(mocks.getHighlight).toHaveBeenCalledWith("p1");
    expect(reader.props!.mark).toEqual({ id: "p1", locator: { kind: "pdf", page: 4, offset: 0.25 }, quote: "系統一" });
  });

  it("opens where it was left when the highlight is gone, of another book, or typed in by hand", async () => {
    mocks.getHighlight.mockRejectedValueOnce(new ApiError(404, "not_found", null));
    open("/books/b1?at=gone");
    await screen.findByTestId("pdf");
    expect(reader.props!.mark).toBeUndefined();
    cleanup();
    mocks.getHighlight.mockResolvedValueOnce(highlight("p9", { doc: { kind: "book", id: "b9" } }));
    open("/books/b1?at=p9");
    await screen.findByTestId("pdf");
    expect(reader.props!.mark).toBeUndefined();
    cleanup();
    mocks.getHighlight.mockResolvedValueOnce(highlight("p8", { locator: undefined }));
    open("/books/b1?at=p8");
    await screen.findByTestId("pdf");
    expect(reader.props!.mark).toBeUndefined();
  });

  it("on a wide screen, a tap does nothing to the bar", async () => {
    open();
    await ready();
    act(() => events().onTap());
    expect(screen.getByRole("heading", { level: 1, name: "快思慢想" })).toBeTruthy();
  });
});

describe("BookReader, an EPUB", () => {
  const epubReady = async () => {
    await screen.findByTestId("epub");
    act(() => events().onReady({ toc: [{ label: "第一章", target: "ch1.xhtml", children: [] }] }));
  };
  beforeEach(() => {
    mocks.getEbook.mockResolvedValue(book({ format: "epub" }));
    localStorage.clear();
  });

  it("opens in the EPUB reader, with no page box or zoom, and shows how far it is read", async () => {
    open();
    await epubReady();
    expect(screen.queryByTestId("pdf")).toBeNull();
    expect(screen.queryByLabelText("頁碼")).toBeNull();
    expect(screen.queryByRole("group", { name: "縮放" })).toBeNull();
    act(() => events().onLocation({ locator: { kind: "epub", cfi: "epubcfi(/6/4!/4/2/1:0)" }, fraction: 0.372, chapter: "第二章" }));
    expect(screen.getByLabelText("讀到哪").textContent).toBe("37%");
    expect(screen.queryByText("載入中…")).toBeNull();
  });

  it("shows an EPUB in the size and colours chosen on 設定, with no controls of its own", async () => {
    localStorage.setItem("think.epubLook", JSON.stringify({ fontSize: 120, theme: "dark" }));
    open();
    await epubReady();
    expect(reader.props!.look).toEqual({ fontSize: 120, theme: "dark" });
    expect(screen.queryByRole("button", { name: "字級與主題" })).toBeNull();
    localStorage.removeItem("think.epubLook");
  });

  it("a PDF has no size or colours to choose", async () => {
    mocks.getEbook.mockResolvedValue(book());
    open();
    await ready();
    expect(screen.queryByRole("button", { name: "字級與主題" })).toBeNull();
  });
});
