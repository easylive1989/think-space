import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { HighlightItem, HighlightRecord } from "@think/shared";
import { ApiError } from "../src/api/client";

const calls = vi.hoisted(() => ({
  listHighlights: vi.fn(), createHighlight: vi.fn(), editHighlight: vi.fn(), deleteHighlight: vi.fn(), getHighlight: vi.fn(),
  placeHighlight: vi.fn(), listSpaces: vi.fn(), listArticles: vi.fn(), createArticle: vi.fn(), putHighlightInArticle: vi.fn(),
}));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, ...calls } };
});
import { HighlightMenu } from "../src/highlights/HighlightMenu";
import { HighlightList } from "../src/highlights/HighlightList";
import { readingOrder } from "../src/highlights/order";
import { useDocHighlights } from "../src/highlights/use-doc-highlights";
import { SendQuoteDialog } from "../src/reader/SendQuoteDialog";

const record = (id: string, extra: Partial<HighlightRecord> = {}): HighlightRecord =>
  ({ id, quote: `引文${id}`, color: "yellow", where: "", version: 1, createdAt: 1, updatedAt: 1, ...extra });
const item = (h: HighlightRecord, placements: HighlightItem["placements"] = []): HighlightItem =>
  ({ highlight: h, label: `快思慢想 ${h.where}`, doc: { kind: "book", id: "b1", title: "快思慢想", format: "pdf" }, placements });
const onPage = (id: string, page: number, offset?: number, extra: Partial<HighlightRecord> = {}) =>
  item(record(id, { doc: { kind: "book", id: "b1" }, locator: { kind: "pdf", page, ...(offset ? { offset } : {}) }, where: `p.${page}`, ...extra }));
const space = (id: string, name: string, updatedAt = 1) => ({ id, name, revision: 1, createdAt: 1, updatedAt });

afterEach(() => { cleanup(); for (const f of Object.values(calls)) f.mockReset(); });

describe("readingOrder", () => {
  it("puts a PDF's highlights by page and place on it, then those typed in by hand, as made", () => {
    const typed = item(record("t1", { doc: { kind: "book", id: "b1" }, where: "p.1", createdAt: 5 }));
    const typedFirst = item(record("t0", { createdAt: 2 }));
    const order = readingOrder([onPage("c", 3), typed, onPage("b", 2, 0.5), typedFirst, onPage("a", 2, 0.1), onPage("d", 2)]);
    expect(order.map((i) => i.highlight.id)).toEqual(["d", "a", "b", "c", "t0", "t1"]);
  });

  it("puts an EPUB's by where they start in the book, and an article's by where they start in its text", () => {
    const epub = (id: string, cfi: string) => item(record(id, { locator: { kind: "epub", cfi } }));
    expect(readingOrder([
      epub("c", "epubcfi(/6/10!/4/2,/1:0,/1:5)"), epub("a", "epubcfi(/6/4[ch1]!/4/2/1:30)"), epub("b", "epubcfi(/6/4!/4/12,/1:2,/3:4)"),
    ]).map((i) => i.highlight.id)).toEqual(["a", "b", "c"]);
    const art = (id: string, start: number) => item(record(id, { locator: { kind: "article", start, prefix: "", suffix: "" } }));
    expect(readingOrder([art("b", 40), art("a", 3)]).map((i) => i.highlight.id)).toEqual(["a", "b"]);
  });
});

describe("HighlightMenu", () => {
  it("offers the four colours and 送到… for a selection, keeping it while pressed", () => {
    const onColor = vi.fn();
    const onSend = vi.fn();
    render(<HighlightMenu at={{ top: 300, left: 200 }} onColor={onColor} onSend={onSend} />);
    const bar = screen.getByRole("toolbar", { name: "畫線" });
    expect(bar.style.top).toBe("300px");
    expect(within(bar).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent))
      .toEqual(["黃", "綠", "藍", "粉紅", "送到…"]);
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    within(bar).getByRole("button", { name: "綠" }).dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    fireEvent.click(within(bar).getByRole("button", { name: "綠" }));
    expect(onColor).toHaveBeenCalledWith("green");
    fireEvent.click(within(bar).getByRole("button", { name: "送到…" }));
    expect(onSend).toHaveBeenCalled();
    expect(within(bar).queryByRole("button", { name: "刪除" })).toBeNull();
  });

  it("offers 放進白板 or 放進文章 first when what is beside it can take the words", () => {
    const onPut = vi.fn();
    const { rerender } = render(<HighlightMenu at={{ top: 300, left: 200 }} onColor={() => {}} onSend={() => {}} put="board" onPut={onPut} />);
    const bar = screen.getByRole("toolbar", { name: "畫線" });
    expect(within(bar).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent))
      .toEqual(["黃", "綠", "藍", "粉紅", "放進白板", "送到…"]);
    fireEvent.click(within(bar).getByRole("button", { name: "放進白板" }));
    expect(onPut).toHaveBeenCalled();
    rerender(<HighlightMenu at={{ top: 300, left: 200 }} onColor={() => {}} onSend={() => {}} put="article" onPut={onPut} />);
    expect(within(bar).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent))
      .toEqual(["黃", "綠", "藍", "粉紅", "放進文章", "送到…"]);
  });

  it("shows a drawn highlight's colour, deletes it, and goes away with Escape or a press elsewhere", () => {
    const onDelete = vi.fn();
    const onClose = vi.fn();
    render(<HighlightMenu at={{ top: 10, left: 10 }} color="blue" onColor={() => {}} onSend={() => {}} onDelete={onDelete} onClose={onClose} />);
    const bar = screen.getByRole("toolbar", { name: "這段畫線" });
    expect(within(bar).getByRole("button", { name: "藍" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(bar).getByRole("button", { name: "黃" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(within(bar).getByRole("button", { name: "刪除" }));
    expect(onDelete).toHaveBeenCalled();
    fireEvent.pointerDown(bar);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("HighlightList", () => {
  it("lists each with its colour, words, where it is and its spaces; one made here is gone to", () => {
    const onGo = vi.fn();
    const here = onPage("h1", 12, 0, { color: "pink", quote: "系統一運作快速" });
    const typed = item(record("h2", { doc: { kind: "book", id: "b1" }, where: "p.40", quote: "紙本抄的" }), [
      { id: "e1", spaceId: "s1", spaceName: "讀書會" }, { id: "e2", spaceId: "s2", spaceName: "專案" },
    ]);
    const lost = item(record("h3", { locator: { kind: "article", start: 9, prefix: "", suffix: "" }, quote: "改掉的字" }));
    render(<HighlightList items={[here, typed, lost]} lost={new Set(["h3"])} onGo={onGo} />);
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]!.querySelector(".hl-dot")!.className).toContain("hl-pink");
    expect(rows[0]!.textContent).toContain("p.12");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: "系統一運作快速" }));
    expect(onGo).toHaveBeenCalledWith(here);
    expect(within(rows[1]!).queryByRole("button")).toBeNull();
    expect(rows[1]!.textContent).toContain("手動 p.40 · 讀書會、專案");
    expect(within(rows[2]!).queryByRole("button")).toBeNull();
    expect(rows[2]!.textContent).toContain("原文已改");
  });

  it("says when there is none yet, while they load, and when they cannot be read", () => {
    const { rerender } = render(<HighlightList items={[]} onGo={() => {}} />);
    expect(screen.getByText(/還沒有畫線/)).toBeTruthy();
    rerender(<HighlightList items={null} onGo={() => {}} />);
    expect(screen.getByText("載入中…")).toBeTruthy();
    rerender(<HighlightList items="error" onGo={() => {}} />);
    expect(screen.getByText("載入失敗，請稍後再試")).toBeTruthy();
  });
});

describe("useDocHighlights", () => {
  const input = { quote: "系統一", color: "green" as const, doc: { kind: "book" as const, id: "b1" }, locator: { kind: "pdf" as const, page: 2 }, where: "p.2" };

  it("reads the book's highlights, adds one, and says when one could not be made", async () => {
    calls.listHighlights.mockResolvedValue([onPage("h1", 1)]);
    const { result } = renderHook(() => useDocHighlights("b1"));
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(calls.listHighlights).toHaveBeenCalledWith("b1");
    const made = onPage("h2", 2);
    calls.createHighlight.mockResolvedValueOnce(made).mockRejectedValueOnce(new ApiError(500, "internal", null));
    await act(async () => { result.current.add(input); });
    expect(calls.createHighlight).toHaveBeenCalledWith(input);
    expect(result.current.items).toEqual([onPage("h1", 1), made]);
    await act(async () => { result.current.add(input); });
    expect(result.current.notice).toContain("請稍後再試");
    act(() => result.current.dismiss());
    expect(result.current.notice).toBeNull();
  });

  it("changes a colour from the version shown, and shows the newer one when it was changed elsewhere", async () => {
    const h1 = onPage("h1", 1);
    calls.listHighlights.mockResolvedValue([h1]);
    const { result } = renderHook(() => useDocHighlights("b1"));
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    const blue = { ...h1, highlight: { ...h1.highlight, color: "blue" as const, version: 2 } };
    calls.editHighlight.mockResolvedValueOnce(blue);
    await act(async () => { result.current.recolor(h1, "blue"); });
    expect(calls.editHighlight).toHaveBeenCalledWith("h1", { base: 1, color: "blue" });
    expect(result.current.items).toEqual([blue]);
    const pink = { ...h1, highlight: { ...h1.highlight, color: "pink" as const, version: 3 } };
    calls.editHighlight.mockRejectedValueOnce(new ApiError(409, "conflict", { error: "conflict", highlight: pink }));
    await act(async () => { result.current.recolor(blue, "green"); });
    expect(result.current.items).toEqual([pink]);
    expect(result.current.notice).toContain("別的地方改過");
  });

  it("deletes one at once when no space has it; else after saying which spaces lose its card", async () => {
    const alone = onPage("h1", 1);
    const shown = onPage("h2", 2, 0, {}) as HighlightItem;
    shown.placements = [{ id: "e1", spaceId: "s1", spaceName: "讀書會" }, { id: "e2", spaceId: "s2", spaceName: "專案 A" }];
    calls.listHighlights.mockResolvedValue([alone, shown]);
    const onCards = vi.fn();
    const { result } = renderHook(() => useDocHighlights("b1", onCards));
    await waitFor(() => expect(result.current.items).toHaveLength(2));
    calls.deleteHighlight.mockResolvedValue({ removed: [] });
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await act(async () => { result.current.remove(alone); });
    expect(confirm).not.toHaveBeenCalled();
    expect(result.current.items).toEqual([shown]);
    expect(onCards).not.toHaveBeenCalled();
    await act(async () => { result.current.remove(shown); });
    expect(confirm.mock.calls[0]![0]).toBe("這段畫線在 2 個白板裡（讀書會、專案 A），刪除後那些卡也會一起刪掉。");
    expect(calls.deleteHighlight).toHaveBeenCalledTimes(1);
    calls.deleteHighlight.mockResolvedValue({ removed: [{ spaceId: "s1", elementId: "e1", revision: 3 }, { spaceId: "s2", elementId: "e2", revision: 5 }] });
    await act(async () => { result.current.remove(shown); });
    expect(calls.deleteHighlight).toHaveBeenLastCalledWith("h2");
    expect(result.current.items).toEqual([]);
    expect(onCards).toHaveBeenCalled();
    confirm.mockRestore();
  });

  it("reads one again (sent to a space), and drops one deleted elsewhere", async () => {
    const h1 = onPage("h1", 1);
    calls.listHighlights.mockResolvedValue([h1]);
    const { result } = renderHook(() => useDocHighlights("b1"));
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    const placed = { ...h1, placements: [{ id: "e1", spaceId: "s1", spaceName: "讀書會" }] };
    calls.getHighlight.mockResolvedValueOnce(placed);
    await act(async () => { result.current.refresh("h1"); });
    expect(result.current.items).toEqual([placed]);
    calls.editHighlight.mockRejectedValueOnce(new ApiError(404, "highlight_not_found", null));
    await act(async () => { result.current.recolor(placed, "pink"); });
    expect(result.current.items).toEqual([]);
    expect(result.current.notice).toBe("這段畫線已經刪除了");
  });
});

describe("useDocHighlights, from one book to the next", () => {
  const b2 = (id: string) => item(record(id, { doc: { kind: "book", id: "b2" }, locator: { kind: "pdf", page: 1 } }));

  it("shows none of the one left for the one opened, nor puts an answer about the one left among its", async () => {
    calls.listHighlights.mockImplementation(async (doc: string) => (doc === "b1" ? [onPage("h1", 1)] : [b2("k1")]));
    const { result, rerender } = renderHook(({ doc }) => useDocHighlights(doc), { initialProps: { doc: "b1" } });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    let made!: (item: HighlightItem) => void;
    calls.createHighlight.mockReturnValueOnce(new Promise((resolve) => { made = resolve; }));
    let failed!: (err: unknown) => void;
    calls.editHighlight.mockReturnValueOnce(new Promise((_, reject) => { failed = reject; }));
    act(() => { void result.current.create({ quote: "系統一", doc: { kind: "book", id: "b1" }, locator: { kind: "pdf", page: 3 } }); });
    act(() => { result.current.recolor(onPage("h1", 1), "blue"); });
    rerender({ doc: "b2" });
    expect(result.current.items).toBeNull();
    await waitFor(() => expect(result.current.items).toEqual([b2("k1")]));
    await act(async () => { made(onPage("h9", 3)); failed(new ApiError(500, "internal", null)); });
    expect(result.current.items).toEqual([b2("k1")]);
    expect(result.current.notice).toBeNull();
  });

  it("highlights the same words at the same place again as the highlight they are, in the colour asked", async () => {
    const h1 = onPage("h1", 2, 0.25, { quote: "系統一" });
    calls.listHighlights.mockResolvedValue([h1]);
    const { result } = renderHook(() => useDocHighlights("b1"));
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    const again = { quote: "系統一", doc: { kind: "book" as const, id: "b1" }, locator: { kind: "pdf" as const, page: 2, offset: 0.25 } };
    let got: HighlightItem | undefined;
    await act(async () => { got = await result.current.create({ ...again, color: "yellow" }); });
    expect(got).toBe(h1);
    const green = { ...h1, highlight: { ...h1.highlight, color: "green" as const, version: 2 } };
    calls.editHighlight.mockResolvedValueOnce(green);
    await act(async () => { result.current.add({ ...again, color: "green" }); });
    expect(calls.editHighlight).toHaveBeenCalledWith("h1", { base: 1, color: "green" });
    expect(calls.createHighlight).not.toHaveBeenCalled();
    expect(result.current.items).toEqual([green]);
    // the same words elsewhere on the page are another highlight
    calls.createHighlight.mockResolvedValueOnce(onPage("h2", 2, 0.75, { quote: "系統一" }));
    await act(async () => { result.current.add({ ...again, locator: { kind: "pdf", page: 2, offset: 0.75 }, color: "green" }); });
    expect(calls.createHighlight).toHaveBeenCalledTimes(1);
    expect(result.current.items).toHaveLength(2);
  });
});

const article = (id: string, title: string, updatedAt: number, extra = {}) =>
  ({ id, title, version: 1, createdAt: 1, updatedAt, ...extra });

describe("SendQuoteDialog", () => {
  beforeEach(() => {
    localStorage.clear();
    calls.listSpaces.mockResolvedValue([space("s1", "認知", 1), space("s2", "行為經濟學", 2)]);
    calls.placeHighlight.mockResolvedValue({ element: {}, revision: 2 });
  });

  it("makes the highlight once, in the colour chosen, and puts it into the space chosen", async () => {
    const made = onPage("h1", 4);
    const make = vi.fn().mockRejectedValueOnce(new TypeError("network")).mockResolvedValue(made);
    const onSent = vi.fn();
    render(<SendQuoteDialog quote="系統一很快" highlight={make} onSent={onSent} onClose={() => {}} />);
    const pick = await screen.findByRole("combobox", { name: "白板" });
    await screen.findByRole("option", { name: "認知" });
    expect((pick as HTMLSelectElement).value).toBe("s2");
    fireEvent.change(pick, { target: { value: "s1" } });
    fireEvent.click(screen.getByRole("radio", { name: "粉紅" }));
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    // it could not be made: nothing is put in, and the next try makes it
    expect((await screen.findByRole("alert")).textContent).toContain("沒有送出");
    expect(calls.placeHighlight).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    const done = await screen.findByRole("status");
    expect(make).toHaveBeenCalledTimes(2);
    expect(make).toHaveBeenLastCalledWith("pink");
    expect(calls.placeHighlight).toHaveBeenCalledWith("s1", "h1");
    expect(done.textContent).toContain("已送到「認知」");
    expect(screen.getByRole("link", { name: "打開白板" }).getAttribute("href")).toBe("/s/s1");
    expect(onSent).toHaveBeenCalledWith(made);
  });

  it("puts a drawn highlight in as it is, with no colour to choose, and a space that has it already is done", async () => {
    const drawn = onPage("h1", 4, 0, { color: "blue" });
    calls.placeHighlight.mockRejectedValueOnce(new ApiError(409, "already_in_space", null));
    render(<SendQuoteDialog quote="系統一很快" highlight={drawn} onClose={() => {}} />);
    await screen.findByRole("option", { name: "認知" });
    expect(screen.queryByRole("radiogroup")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    expect((await screen.findByRole("status")).textContent).toContain("已送到「行為經濟學」");
    expect(calls.placeHighlight).toHaveBeenCalledWith("s2", "h1");
  });

  it("puts the highlight at the end of the article chosen, found by its words, and remembers 文章 and the article", async () => {
    calls.listArticles.mockResolvedValue([
      article("a1", "週記", 3), article("a2", "讀書筆記：遠端工作", 2), article("a3", "存下來的網頁", 5, { format: "html" }),
    ]);
    calls.putHighlightInArticle.mockResolvedValue({});
    const made = onPage("h1", 4);
    const onSent = vi.fn();
    const first = render(<SendQuoteDialog quote="系統一很快" highlight={vi.fn().mockResolvedValue(made)} onSent={onSent} onClose={() => {}} />);
    const dialog = screen.getByRole("dialog", { name: "送到" });
    expect(within(dialog).getByRole("tab", { name: "白板" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(within(dialog).getByRole("tab", { name: "文章" }));
    // only markdown articles, the newest first, then a new note
    await within(dialog).findByRole("option", { name: "週記" });
    expect(within(dialog).getAllByRole("option").map((o) => o.textContent)).toEqual(["週記", "讀書筆記：遠端工作", "新筆記，放這段引文"]);
    expect(within(dialog).getByRole("option", { name: "週記" }).getAttribute("aria-selected")).toBe("true");
    const search = within(dialog).getByRole("combobox", { name: "文章" });
    fireEvent.change(search, { target: { value: "遠端" } });
    expect(within(dialog).getAllByRole("option").map((o) => o.textContent)).toEqual(["讀書筆記：遠端工作", "新筆記，放這段引文"]);
    expect(within(dialog).getByRole("option", { name: "讀書筆記：遠端工作" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(within(dialog).getByRole("button", { name: "送出" }));
    const done = await within(dialog).findByRole("status");
    expect(calls.putHighlightInArticle).toHaveBeenCalledWith("a2", "h1");
    expect(done.textContent).toContain("已加到「讀書筆記：遠端工作」的最後");
    expect(within(dialog).getByRole("link", { name: "打開文章" }).getAttribute("href")).toBe("/read/a2");
    expect(onSent).toHaveBeenCalledWith(made);
    first.unmount();
    // next time: 文章, that article first and chosen
    render(<SendQuoteDialog quote="q" highlight={made} onClose={() => {}} />);
    await screen.findByRole("option", { name: "讀書筆記：遠端工作" });
    expect(screen.getByRole("tab", { name: "文章" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByRole("option")[0]!.getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByRole("option")[0]!.textContent).toBe("讀書筆記：遠端工作");
  });

  it("makes a new note of the quote, only once when putting it in fails", async () => {
    calls.listArticles.mockResolvedValue([]);
    calls.createArticle.mockResolvedValue({ id: "n1", title: "快思慢想的筆記" });
    calls.putHighlightInArticle.mockRejectedValueOnce(new TypeError("network")).mockResolvedValue({});
    const drawn: HighlightItem = { ...onPage("h1", 4), doc: { kind: "book", id: "b1", title: "快思慢想", format: "pdf" } };
    render(<SendQuoteDialog quote="q" highlight={drawn} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("tab", { name: "文章" }));
    expect((await screen.findByRole("option", { name: "新筆記，放這段引文" })).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    expect((await screen.findByRole("status")).textContent).toContain("已加到「快思慢想的筆記」的最後");
    expect(calls.createArticle).toHaveBeenCalledTimes(1);
    expect(calls.createArticle).toHaveBeenCalledWith({ title: "快思慢想的筆記" });
    expect(calls.putHighlightInArticle).toHaveBeenLastCalledWith("n1", "h1");
  });

  it("says why it was not sent", async () => {
    calls.placeHighlight.mockRejectedValueOnce(new ApiError(500, "internal", null))
      .mockRejectedValueOnce(new ApiError(404, "highlight_not_found", null));
    render(<SendQuoteDialog quote="q" highlight={onPage("h1", 1)} onClose={() => {}} />);
    await screen.findByRole("option", { name: "認知" });
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    expect((await screen.findByRole("alert")).textContent).toContain("請稍後再試");
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("這段畫線已經刪除了"));
  });
});
