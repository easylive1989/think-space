import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CardPlacement } from "@think/shared";
import { InfoPanel } from "../src/canvas/InfoPanel";
import { ApiError } from "../src/api/client";

const calls = vi.hoisted(() => ({ relations: vi.fn(), mentionedBy: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, relations: calls.relations, mentionedBy: calls.mentionedBy } };
});

const ok = (id: string, label: string, spaceName = "本書") => ({ status: "ok", id, spaceId: "s", spaceName, kind: "sticky", label });
const rel = (patch: object = {}) => ({ element: ok("x", "X"), mentions: [], mentionedBy: [], arrows: [], ...patch });
const copies: CardPlacement[] = [{ id: "c2", spaceId: "s2", spaceName: "原子習慣" }, { id: "c3", spaceId: "s3", spaceName: "深度工作" }];

type Props = Parameters<typeof InfoPanel>[0];
const panel = (props: Partial<Props> = {}) => (
  <InfoPanel tab="card" onTab={() => {}} elementId="x" shareable spaceId="s1" refreshKey={1}
    onOpen={() => {}} onGo={() => {}} onClose={() => {}} under="row" {...props} />
);
const headings = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);

afterEach(() => { cleanup(); vi.restoreAllMocks(); calls.relations.mockReset(); calls.mentionedBy.mockReset(); });

describe("InfoPanel", () => {
  it("has a tab for the selected card and one for the space, and asks for a card when none is selected", () => {
    const onTab = vi.fn();
    render(panel({ elementId: null, onTab }));
    expect(screen.getByRole("complementary", { name: "資訊" })).toBeTruthy();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => [t.textContent, t.getAttribute("aria-selected")])).toEqual([["這張卡", "true"], ["這個白板", "false"]]);
    expect(screen.getByText("選一張卡就會顯示它的關聯")).toBeTruthy();
    expect(calls.relations).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "這個白板" }));
    expect(onTab).toHaveBeenCalledWith("space");
  });

  it("lists what mentions the card, what it mentions, its arrows and where else it is, each with a count", async () => {
    calls.relations.mockResolvedValue(rel({ mentionedBy: [ok("a", "提到它的卡")], mentions: [ok("b", "乙"), ok("c", "丙", "別本書")] }));
    render(panel({ placements: copies }));
    await waitFor(() => expect(screen.getByText("提到它的卡")).toBeTruthy());
    expect(calls.relations).toHaveBeenCalledWith("x");
    expect(headings()).toEqual(["被提到 1", "提到 2", "箭頭 0", "共用 2"]);
    expect(screen.getByText("沒有")).toBeTruthy();
    expect(screen.getByText("別本書")).toBeTruthy();
  });

  it("says a card that is not shared is in this space only", async () => {
    calls.relations.mockResolvedValue(rel());
    render(panel());
    await waitFor(() => expect(headings()).toContain("共用 0"));
    expect(screen.getByText("只在這個白板")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "解除共用" })).toBeNull();
  });

  it("shows deleted and private items as text and opens only ok ones", async () => {
    calls.relations.mockResolvedValue(rel({ mentions: [{ status: "deleted", id: "d" }, { status: "private", id: "p" }, ok("y", "可以點")] }));
    const onOpen = vi.fn();
    render(panel({ onOpen }));
    await waitFor(() => expect(screen.getByText("可以點")).toBeTruthy());
    expect(screen.getByText("已刪除的內容").closest("button")).toBeNull();
    expect(screen.getByText("私人內容").closest("button")).toBeNull();
    fireEvent.click(screen.getByText("可以點"));
    expect(onOpen).toHaveBeenCalledWith(ok("y", "可以點"));
  });

  it("marks a mentioned space as a whole space", async () => {
    const book = { status: "ok", id: "s2", spaceId: "s2", spaceName: "原子習慣", kind: "space", label: "原子習慣" };
    calls.relations.mockResolvedValue(rel({ mentions: [book] }));
    render(panel());
    await waitFor(() => expect(screen.getByRole("button", { name: "原子習慣" })).toBeTruthy());
    expect(screen.getByText("白板")).toBeTruthy();
  });

  it("explains an element that is not saved yet, and a failed load", async () => {
    calls.relations.mockRejectedValueOnce(new ApiError(404, "not_found", null));
    const { rerender } = render(panel());
    await waitFor(() => expect(screen.getByText("這個元素還沒存到伺服器")).toBeTruthy());
    calls.relations.mockRejectedValueOnce(new Error("down"));
    rerender(panel({ refreshKey: 2 }));
    await waitFor(() => expect(screen.getByText("載入失敗，請稍後再試")).toBeTruthy());
  });

  it("reloads when the refresh key or the selected card changes, never showing one card's links as another's", async () => {
    calls.relations.mockResolvedValue(rel({ mentions: [ok("y", "x 提到的")] }));
    const { rerender } = render(panel());
    await waitFor(() => expect(screen.getByText("x 提到的")).toBeTruthy());
    rerender(panel({ refreshKey: 2 }));
    await waitFor(() => expect(calls.relations).toHaveBeenCalledTimes(2));
    calls.relations.mockReturnValue(new Promise(() => {}));
    rerender(panel({ refreshKey: 2, elementId: "z" }));
    expect(calls.relations).toHaveBeenLastCalledWith("z");
    expect(screen.queryByText("x 提到的")).toBeNull();
    expect(screen.getByText("載入中…")).toBeTruthy();
  });

  it("has no 共用 for what cannot be shared (arrows, images, Excalidraw's own shapes)", async () => {
    calls.relations.mockResolvedValue(rel());
    render(panel({ shareable: false }));
    await waitFor(() => expect(headings()).toEqual(["被提到 0", "提到 0", "箭頭 0"]));
  });

  it("brings 共用 into view once the rest has loaded above it, when opened from the card's 共 N 個白板", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    let answer!: (r: object) => void;
    calls.relations.mockReturnValue(new Promise((done) => { answer = done; }));
    const { rerender } = render(panel({ placements: copies, scrollToShared: 1 }));
    answer(rel({ mentionedBy: [ok("a", "很多卡之一")] }));
    await waitFor(() => expect(screen.getByText("很多卡之一")).toBeTruthy());
    expect(scroll).toHaveBeenCalled();
    expect((scroll.mock.contexts.at(-1) as HTMLElement).querySelector("h3")?.textContent).toBe("共用 2");
    // the badge again: again
    scroll.mockClear();
    rerender(panel({ placements: copies, scrollToShared: 2 }));
    expect(scroll).toHaveBeenCalledTimes(1);
    scroll.mockClear();
    rerender(panel({ placements: copies, scrollToShared: undefined, refreshKey: 3 }));
    await waitFor(() => expect(calls.relations).toHaveBeenCalledTimes(2));
    expect(scroll).not.toHaveBeenCalled();
  });

  it("goes to a shared card's other spaces, and unshares only after asking", async () => {
    calls.relations.mockResolvedValue(rel());
    const onGo = vi.fn(); const onUnshare = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(panel({ placements: copies, onGo, onUnshare }));
    expect(screen.getByText("這張卡也在另外 2 個白板，在任何一個改內容，其他地方都會跟著變。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "深度工作" }));
    expect(onGo).toHaveBeenCalledWith(copies[1]);
    fireEvent.click(screen.getByRole("button", { name: "解除共用" }));
    expect(onUnshare).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "解除共用" }));
    await waitFor(() => expect(onUnshare).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("offers no unsharing without a way to (read-only)", () => {
    calls.relations.mockResolvedValue(rel());
    render(panel({ placements: copies }));
    expect(screen.queryByRole("button", { name: "解除共用" })).toBeNull();
  });

  it("lists what mentions the whole space on its tab, loading only that", async () => {
    calls.mentionedBy.mockResolvedValue([ok("c1", "讀後感", "別本書"), { status: "private", id: "p" }]);
    const onOpen = vi.fn();
    render(panel({ tab: "space", onOpen }));
    await waitFor(() => expect(screen.getByText("讀後感")).toBeTruthy());
    expect(calls.mentionedBy).toHaveBeenCalledWith("s1");
    expect(calls.relations).not.toHaveBeenCalled();
    expect(screen.getByRole("tab", { name: "這個白板" }).getAttribute("aria-selected")).toBe("true");
    // cards and articles alike
    expect(headings()).toEqual(["被提到 2"]);
    fireEvent.click(screen.getByText("讀後感"));
    expect(onOpen).toHaveBeenCalledWith(ok("c1", "讀後感", "別本書"));
  });

  it("says when nothing mentions the space, reloads with the refresh key, and says when loading fails", async () => {
    calls.mentionedBy.mockResolvedValueOnce([]);
    const { rerender } = render(panel({ tab: "space" }));
    await waitFor(() => expect(screen.getByText("沒有")).toBeTruthy());
    calls.mentionedBy.mockRejectedValueOnce(new Error("down"));
    rerender(panel({ tab: "space", refreshKey: 2 }));
    await waitFor(() => expect(screen.getByText("載入失敗，請稍後再試")).toBeTruthy());
    expect(calls.mentionedBy).toHaveBeenCalledTimes(2);
  });

  it("shows a private mention of the space as text, not a link", async () => {
    calls.mentionedBy.mockResolvedValue([{ status: "private", id: "p" }]);
    render(panel({ tab: "space" }));
    await waitFor(() => expect(screen.getByText("私人內容")).toBeTruthy());
    expect(screen.getByText("私人內容").closest("button")).toBeNull();
  });

  it("is a set of tabs: each controls its panel, and the arrow keys move between them", () => {
    const onTab = vi.fn();
    render(panel({ elementId: null, onTab }));
    const [card, space] = screen.getAllByRole("tab");
    expect(screen.getByRole("tablist").getAttribute("aria-label")).toBe("資訊");
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(card!.id);
    expect(card!.getAttribute("aria-controls")).toBe(screen.getByRole("tabpanel").id);
    expect([card!.tabIndex, space!.tabIndex]).toEqual([0, -1]);
    fireEvent.keyDown(card!, { key: "ArrowRight" });
    expect(onTab).toHaveBeenLastCalledWith("space");
    fireEvent.keyDown(card!, { key: "ArrowLeft" });
    expect(onTab).toHaveBeenLastCalledWith("space");
  });

  it("keeps its keys from the canvas (Delete would remove the selected card), and closes on Escape", () => {
    const onClose = vi.fn();
    const onDocumentKey = vi.fn();
    document.addEventListener("keydown", onDocumentKey);
    document.addEventListener("keyup", onDocumentKey);
    render(panel({ elementId: null, onClose }));
    const tab = screen.getByRole("tab", { name: "這張卡" });
    fireEvent.keyDown(tab, { key: "Delete" });
    fireEvent.keyUp(tab, { key: "Delete" });
    expect(onDocumentKey).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(tab, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", onDocumentKey);
    document.removeEventListener("keyup", onDocumentKey);
  });

  it("closes", () => {
    const onClose = vi.fn();
    render(panel({ elementId: null, onClose }));
    fireEvent.click(screen.getByRole("button", { name: "關閉" }));
    expect(onClose).toHaveBeenCalled();
  });
});
