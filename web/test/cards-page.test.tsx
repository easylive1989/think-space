import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CardWallPage, WallCard } from "@think/shared";
import { CardsPage } from "../src/cards/CardsPage";
import { ApiError } from "../src/api/client";

const mocks = vi.hoisted(() => ({
  listCards: vi.fn(), listSpaces: vi.fn(), editCard: vi.fn(), deleteCard: vi.fn(), getCard: vi.fn(),
  getHighlight: vi.fn(), editHighlight: vi.fn(), deleteHighlight: vi.fn(), searchTargets: vi.fn(async () => []),
}));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, ...mocks } };
});
const auth = vi.hoisted(() => ({ owner: true }));
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: auth.owner, loading: false, logout: vi.fn() }) }));

afterEach(() => {
  cleanup();
  for (const m of Object.values(mocks)) m.mockReset();
  history.replaceState(null, "", "/");
  auth.owner = true;
});

const NOW = Date.now();
const sticky: WallCard = {
  kind: "sticky", id: "k1", text: "系統一{{red|快}}\n見 [[x1|錨定]]", editedAt: NOW - 120_000,
  look: { backgroundColor: "#caffbf", customData: { kind: "sticky" } },
  placements: [{ id: "e2", spaceId: "s2", spaceName: "書 B" }, { id: "e1", spaceId: "s1", spaceName: "書 A" }],
  elementId: "e2", version: 4,
};
const quote: WallCard = {
  kind: "quote", id: "h1", text: "習慣是複利\n\n— [[h1|原子習慣 p.3]]", editedAt: NOW - 3_600_000,
  look: { customData: { kind: "quote", color: "green", sourced: true } }, placements: [{ id: "q1", spaceId: "s1", spaceName: "書 A" }],
  elementId: "q1", version: 1,
};
const loose: WallCard = {
  kind: "highlight", id: "h2", editedAt: NOW - 86_400_000,
  summary: { status: "ok", id: "h2", kind: "highlight", label: "快思慢想 p.12", color: "pink", quote: "系統二很懶", placements: [],
    doc: { kind: "book", id: "b1", format: "pdf", at: true } },
};
const page = (cards: WallCard[], next: string | null = null): CardWallPage => ({ cards, next });

function at(url: string) {
  history.replaceState(null, "", url);
  mocks.listSpaces.mockResolvedValue([{ id: "s1", name: "書 A" }, { id: "s2", name: "書 B" }]);
  return render(<CardsPage />);
}

describe("CardsPage", () => {
  it("draws every kind of card as it looks, with where it is and when it was edited", async () => {
    mocks.listCards.mockResolvedValue(page([sticky, quote, loose]));
    at("/cards");
    const wall = await screen.findByRole("list", { name: "卡片" });
    const items = within(wall).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(mocks.listCards).toHaveBeenCalledWith({ kind: "all", space: undefined, limit: 60 });

    const note = items[0]!;
    expect(note.querySelector(".card.sticky")!.getAttribute("style")).toContain("background: rgb(202, 255, 191)");
    expect(note.querySelector(".tc-red")!.textContent).toBe("快");
    expect(note.querySelector(".mention")!.textContent).toBe("錨定");
    expect(within(note).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")]))
      .toEqual([["書 B", "/s/s2?focus=e2"], ["書 A", "/s/s1?focus=e1"]]);
    expect(note.textContent).not.toContain("分鐘前");

    expect(items[1]!.querySelector(".card.quote.hl-green .quote-text")!.textContent).toBe("習慣是複利");
    const h = items[2]!;
    expect(h.querySelector(".card.quote.hl-pink")!.textContent).toContain("系統二很懶");
    expect(h.textContent).not.toContain("沒有放進白板");
    expect(within(h).getByRole("link", { name: "快思慢想 p.12" }).getAttribute("href")).toBe("/books/b1?at=h2");
  });

  it("opens a card in the space it was last edited in when its face is clicked", async () => {
    mocks.listCards.mockResolvedValue(page([sticky, loose]));
    at("/cards");
    const [note, h] = within(await screen.findByRole("list", { name: "卡片" })).getAllByRole("listitem");
    fireEvent.click(note!.querySelector(".wall-card-face")!);
    expect(location.pathname + location.search).toBe("/s/s2?focus=e2");
    fireEvent.click(h!.querySelector(".wall-card-face")!);
    expect(location.pathname + location.search).toBe("/books/b1?at=h2");
  });

  it("narrows by kind and space, in the address, and asks again", async () => {
    mocks.listCards.mockResolvedValue(page([]));
    at("/cards?kind=quote");
    await screen.findByText("沒有符合的卡片");
    expect(mocks.listCards).toHaveBeenLastCalledWith({ kind: "quote", space: undefined, limit: 60 });
    expect(screen.getByRole("radio", { name: "畫線卡" }).getAttribute("aria-checked")).toBe("true");
    // highlights in no space are not a filter of their own any more
    expect(screen.queryByRole("radio", { name: "未放進白板的畫線" })).toBeNull();
    // nor are embeds: they are not cards (2026-12-10)
    expect(screen.getAllByRole("radio").map((r) => r.textContent)).toEqual(["全部", "便利貼", "畫線卡"]);

    fireEvent.click(screen.getByRole("radio", { name: "便利貼" }));
    await waitFor(() => expect(mocks.listCards).toHaveBeenLastCalledWith({ kind: "sticky", space: undefined, limit: 60 }));
    expect(location.search).toBe("?kind=sticky");

    await waitFor(() => expect(screen.getByRole("option", { name: "書 B" })).toBeTruthy());
    fireEvent.change(screen.getByRole("combobox", { name: "白板" }), { target: { value: "s2" } });
    await waitFor(() => expect(mocks.listCards).toHaveBeenLastCalledWith({ kind: "sticky", space: "s2", limit: 60 }));
    expect(location.search).toBe("?kind=sticky&space=s2");

    fireEvent.click(screen.getByRole("radio", { name: "全部" }));
    await waitFor(() => expect(location.search).toBe("?space=s2"));
    expect(mocks.listCards).toHaveBeenLastCalledWith({ kind: "all", space: "s2", limit: 60 });
  });

  it("keeps going when a page comes back empty but there is more", async () => {
    mocks.listCards.mockResolvedValueOnce(page([], "c1")).mockResolvedValueOnce(page([quote]));
    at("/cards");
    fireEvent.click(await screen.findByRole("button", { name: "載入更多" }));
    await waitFor(() => expect(within(screen.getByRole("list", { name: "卡片" })).getAllByRole("listitem")).toHaveLength(1));
    expect(mocks.listCards).toHaveBeenLastCalledWith({ kind: "all", space: undefined, limit: 60, before: "c1" });
  });

  it("asks for the next page once however often it is asked for", async () => {
    let answer!: (p: CardWallPage) => void;
    mocks.listCards.mockResolvedValueOnce(page([sticky], "c1")).mockReturnValueOnce(new Promise((r) => { answer = r; }));
    at("/cards");
    const button = await screen.findByRole("button", { name: "載入更多" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(mocks.listCards).toHaveBeenCalledTimes(2);
    answer(page([quote]));
    await waitFor(() => expect(within(screen.getByRole("list", { name: "卡片" })).getAllByRole("listitem")).toHaveLength(2));
  });

  it("lines a card's text up as on its canvas", async () => {
    const framed: WallCard = { ...sticky, id: "k2", look: { customData: { kind: "sticky", textAlign: "center", verticalAlign: "middle" } } };
    const right: WallCard = { ...sticky, id: "k3", look: { customData: { kind: "sticky", textAlign: "right", verticalAlign: "bottom" } } };
    mocks.listCards.mockResolvedValue(page([sticky, framed, right]));
    at("/cards");
    const faces = within(await screen.findByRole("list", { name: "卡片" })).getAllByRole("listitem")
      .map((li) => li.querySelector<HTMLElement>(".card.sticky")!);
    expect([faces[0]!.style.textAlign, faces[0]!.style.justifyContent]).toEqual(["left", "flex-start"]);
    expect([faces[1]!.style.textAlign, faces[1]!.style.justifyContent]).toEqual(["center", "center"]);
    expect([faces[2]!.style.textAlign, faces[2]!.style.justifyContent]).toEqual(["right", "flex-end"]);
  });

  it("says when there are no cards at all", async () => {
    mocks.listCards.mockResolvedValue(page([]));
    at("/cards");
    expect(await screen.findByText("還沒有卡片")).toBeTruthy();
  });

  it("loads the next page after the last", async () => {
    mocks.listCards.mockResolvedValueOnce(page([sticky], "c1")).mockResolvedValueOnce(page([quote]));
    at("/cards");
    fireEvent.click(await screen.findByRole("button", { name: "載入更多" }));
    await waitFor(() => expect(within(screen.getByRole("list", { name: "卡片" })).getAllByRole("listitem")).toHaveLength(2));
    expect(mocks.listCards).toHaveBeenLastCalledWith({ kind: "all", space: undefined, limit: 60, before: "c1" });
    expect(screen.queryByRole("button", { name: "載入更多" })).toBeNull();
  });

  it("asks nothing of the server for a visitor", async () => {
    auth.owner = false;
    at("/cards");
    expect(screen.getByText(/只有擁有者/)).toBeTruthy();
    expect(mocks.listCards).not.toHaveBeenCalled();
    expect(mocks.listSpaces).not.toHaveBeenCalled();
  });

  it("changes a sticky's colour from its ⋯, every copy of it, and shows it changed", async () => {
    mocks.listCards.mockResolvedValue(page([sticky]));
    at("/cards");
    const item = within(await screen.findByRole("list", { name: "卡片" })).getAllByRole("listitem")[0]!;
    fireEvent.click(within(item).getByRole("button", { name: / 的選單$/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "編輯便利貼…" }));
    const dialog = screen.getByRole("dialog", { name: "編輯便利貼" });
    expect(dialog.textContent).toContain("共用在 2 個白板（「書 B」、「書 A」）");
    const saved: WallCard = { ...sticky, version: 5, look: { ...sticky.look, backgroundColor: "#a0c4ff" } };
    mocks.editCard.mockResolvedValue({ card: saved });
    fireEvent.click(within(dialog).getByRole("radio", { name: "底色 藍" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "儲存" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.editCard).toHaveBeenCalledWith("e2", { base: 4, color: "#a0c4ff" });
    expect(document.querySelector(".card.sticky")!.getAttribute("style")).toContain("background: rgb(160, 196, 255)");
  });

  it("shows every card for an address from before embeds left the wall", async () => {
    mocks.listCards.mockResolvedValue(page([sticky]));
    at("/cards?kind=embed");
    await screen.findByRole("list", { name: "卡片" });
    expect(mocks.listCards).toHaveBeenLastCalledWith({ kind: "all", space: undefined, limit: 60 });
    expect(screen.getByRole("radio", { name: "全部" }).getAttribute("aria-checked")).toBe("true");
  });

  it("deletes a sticky from every space it is in, after saying which", async () => {
    mocks.listCards.mockResolvedValue(page([sticky, quote]));
    at("/cards");
    const item = within(await screen.findByRole("list", { name: "卡片" })).getAllByRole("listitem")[0]!;
    fireEvent.click(within(item).getByRole("button", { name: / 的選單$/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "刪除…" }));
    const ask = screen.getByRole("dialog", { name: "要刪除這張便利貼嗎？" });
    expect(ask.textContent).toContain("共用在 2 個白板（「書 B」、「書 A」），會從每個白板拿掉");
    mocks.deleteCard.mockResolvedValue(undefined);
    fireEvent.click(within(ask).getByRole("button", { name: "刪除" }));
    await waitFor(() => expect(within(screen.getByRole("list", { name: "卡片" })).getAllByRole("listitem")).toHaveLength(1));
    expect(mocks.deleteCard).toHaveBeenCalledWith("e2", 4);
    expect(screen.getByRole("status").textContent).toBe("已刪除");
  });

  it("deletes a highlight in no space, and one with cards, as the highlight", async () => {
    mocks.listCards.mockResolvedValue(page([quote, loose]));
    at("/cards");
    const items = () => within(screen.getByRole("list", { name: "卡片" })).getAllByRole("listitem");
    await screen.findByRole("list", { name: "卡片" });
    mocks.deleteHighlight.mockResolvedValue({ removed: [] });
    fireEvent.click(within(items()[1]!).getByRole("button", { name: / 的選單$/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "刪除…" }));
    expect(screen.getByRole("dialog", { name: "要刪除這段畫線嗎？" }).textContent).toContain("沒有放進任何白板");
    fireEvent.click(screen.getByRole("button", { name: "刪除" }));
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(mocks.deleteHighlight).toHaveBeenCalledWith("h2");
    fireEvent.click(within(items()[0]!).getByRole("button", { name: / 的選單$/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "刪除…" }));
    expect(screen.getByRole("dialog", { name: "要刪除這段畫線嗎？" }).textContent).toContain("1 個白板（「書 A」），刪除畫線會一起拿掉這些畫線卡");
    fireEvent.click(screen.getByRole("button", { name: "刪除" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "卡片" })?.querySelectorAll("li.wall-card").length ?? 0).toBe(0));
    expect(mocks.deleteHighlight).toHaveBeenLastCalledWith("h1");
  });

  it("edits a highlight's card with the highlight's form, then shows the card as it is now", async () => {
    mocks.listCards.mockResolvedValue(page([quote]));
    at("/cards");
    const item = within(await screen.findByRole("list", { name: "卡片" })).getAllByRole("listitem")[0]!;
    const typed = {
      highlight: { id: "h1", quote: "習慣是複利", color: "green" as const, where: "", source: "原子習慣 p.3", version: 2, createdAt: 1, updatedAt: 1 },
      label: "原子習慣 p.3", placements: quote.kind === "quote" ? quote.placements : [],
    };
    mocks.getHighlight.mockResolvedValue(typed);
    fireEvent.click(within(item).getByRole("button", { name: / 的選單$/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "編輯畫線…" }));
    const field = await screen.findByRole("textbox", { name: "引文" });
    expect(screen.getByRole("dialog", { name: "編輯畫線" }).textContent).toContain("1 個白板上的畫線卡會跟著變");
    mocks.editHighlight.mockResolvedValue({ ...typed, highlight: { ...typed.highlight, quote: "習慣是複利的", version: 3 } });
    mocks.getCard.mockResolvedValue({ ...quote, text: "習慣是複利的\n\n— [[h1|原子習慣 p.3]]" });
    fireEvent.change(field, { target: { value: "習慣是複利的" } });
    fireEvent.click(screen.getByRole("button", { name: "儲存" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.editHighlight).toHaveBeenCalledWith("h1", expect.objectContaining({ base: 2, quote: "習慣是複利的" }));
    await waitFor(() => expect(document.querySelector(".quote-text")!.textContent).toBe("習慣是複利的"));
  });

  it("deletes the card as it is now after a conflict, on the second press", async () => {
    mocks.listCards.mockResolvedValue(page([sticky]));
    at("/cards");
    const item = within(await screen.findByRole("list", { name: "卡片" })).getAllByRole("listitem")[0]!;
    fireEvent.click(within(item).getByRole("button", { name: / 的選單$/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "刪除…" }));
    const now: WallCard = { ...sticky, version: 6, placements: [sticky.kind === "sticky" ? sticky.placements[0]! : undefined!] };
    mocks.deleteCard.mockRejectedValueOnce(new ApiError(409, "conflict", { error: "conflict", card: now })).mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole("button", { name: "刪除" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("要刪除請再按一次"));
    expect(screen.getByRole("dialog").textContent).toContain("會從白板「書 B」拿掉");
    fireEvent.click(screen.getByRole("button", { name: "刪除" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.deleteCard).toHaveBeenLastCalledWith("e2", 6);
  });

  it("closes a dialog with Escape, but not when the click is inside it", async () => {
    mocks.listCards.mockResolvedValue(page([sticky]));
    at("/cards");
    const item = within(await screen.findByRole("list", { name: "卡片" })).getAllByRole("listitem")[0]!;
    fireEvent.click(within(item).getByRole("button", { name: / 的選單$/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "刪除…" }));
    const dialog = screen.getByRole("dialog", { name: "要刪除這張便利貼嗎？" });
    fireEvent.mouseDown(dialog);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(within(dialog).getByRole("button", { name: "刪除" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps the wall while another filter is read, and a slow answer for the one before does not land", async () => {
    mocks.listCards.mockResolvedValueOnce(page([sticky, quote]));
    at("/cards");
    const items = () => within(screen.getByRole("list", { name: "卡片" })).getAllByRole("listitem").length;
    await screen.findByRole("list", { name: "卡片" });
    const answers: ((p: CardWallPage) => void)[] = [];
    mocks.listCards.mockImplementation(() => new Promise((r) => { answers.push(r); }));
    fireEvent.click(screen.getByRole("radio", { name: "便利貼" }));
    expect(items()).toBe(2);
    expect(screen.getByRole("list", { name: "卡片" }).getAttribute("aria-busy")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "畫線卡" }));
    await act(async () => answers[1]!(page([quote])));
    expect(items()).toBe(1);
    await act(async () => answers[0]!(page([sticky, sticky, sticky])));
    expect(items()).toBe(1);
    expect(screen.getByRole("list", { name: "卡片" }).getAttribute("aria-busy")).toBeNull();
  });

  it("shows the wall it had when it is opened again, then the cards there are now", async () => {
    mocks.listCards.mockResolvedValueOnce(page([sticky], "c1")).mockResolvedValueOnce(page([quote]));
    at("/cards");
    fireEvent.click(await screen.findByRole("button", { name: "載入更多" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    cleanup();
    // the later card was deleted meanwhile
    mocks.listCards.mockResolvedValueOnce(page([sticky]));
    at("/cards");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
  });
});
