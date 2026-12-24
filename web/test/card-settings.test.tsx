import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CardPlacement } from "@think/shared";
import { CardSettingsPanel } from "../src/canvas/CardSettings";
import { ApiError } from "../src/api/client";

const calls = vi.hoisted(() => ({ relations: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, relations: calls.relations } };
});

afterEach(() => { cleanup(); calls.relations.mockReset(); });

const ok = (id: string) => ({ status: "ok", id, spaceId: "s", spaceName: "本書", kind: "sticky", label: id });
const copies: CardPlacement[] = [{ id: "c2", spaceId: "s2", spaceName: "原子習慣" }];
type Props = Parameters<typeof CardSettingsPanel>[0];
const panel = (props: Partial<Props> = {}) => {
  const h = { onImageTitle: vi.fn(), onEmbedTitle: vi.fn(), onFontSize: vi.fn(), onAlign: vi.fn(), onColor: vi.fn() };
  render(<CardSettingsPanel cardFontSize={null} cardAlign={null} stickySelected={false} {...h} {...props} />);
  return h;
};
const legends = () => [...document.querySelectorAll("legend")].map((l) => l.textContent);

describe("CardSettingsPanel", () => {
  it("lays the selected cards' settings out like the rows of Excalidraw's panel under it", () => {
    const h = panel({ cardFontSize: 14, cardAlign: { textAlign: "left", verticalAlign: "top" }, stickySelected: true });
    expect(legends()).toEqual(["字級", "文字對齊", "顏色"]);
    expect(document.querySelectorAll(".buttonList").length).toBe(4);
    const sizes = screen.getByRole("group", { name: "字體大小" });
    expect(sizes.querySelector('[aria-pressed="true"]')?.className).toContain("active");
    fireEvent.click(screen.getByRole("button", { name: "字體大小 特大" }));
    expect(h.onFontSize).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "置底" }));
    expect(h.onAlign).toHaveBeenCalledWith({ verticalAlign: "bottom" });
    fireEvent.click(screen.getByRole("button", { name: "便利貼顏色 白色" }));
    expect(h.onColor).toHaveBeenCalledWith("#ffffff");
  });

  it("shows only what applies: an image's title alone", () => {
    const h = panel({ imageTitle: "" });
    expect(legends()).toEqual(["圖片標題"]);
    const box = screen.getByRole("textbox", { name: "圖片標題" });
    fireEvent.change(box, { target: { value: "第 12 頁" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(h.onImageTitle).toHaveBeenCalledWith("第 12 頁");
  });

  it("counts what mentions the card and where else it is, and opens the info panel there", async () => {
    calls.relations.mockResolvedValue({ element: ok("x"), mentions: [], mentionedBy: [ok("a"), ok("b")], arrows: [] });
    const onOpen = vi.fn();
    panel({ relations: { elementId: "x", shareable: true, placements: copies, refreshKey: 1, onOpen } });
    expect(legends()).toEqual(["關聯"]);
    const button = screen.getByRole("button", { name: /關聯/ });
    await waitFor(() => expect(button.textContent).toBe("被提到 2 · 共用 1"));
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(calls.relations).toHaveBeenCalledWith("x");
  });

  it("leaves 共用 out where it does not apply; nothing mentions a card not yet saved; no count when it cannot be had", async () => {
    calls.relations.mockRejectedValue(new ApiError(404, "not_found", null));
    panel({ relations: { elementId: "x", shareable: false, refreshKey: 1, onOpen: () => {} } });
    const button = screen.getByRole("button", { name: /關聯/ });
    expect(button.textContent).toBe("被提到 …");
    await waitFor(() => expect(button.textContent).toBe("被提到 0"));
    cleanup();
    calls.relations.mockRejectedValue(new ApiError(500, "boom", null));
    panel({ relations: { elementId: "x", shareable: true, refreshKey: 1, onOpen: () => {} } });
    await waitFor(() => expect(screen.getByRole("button", { name: /關聯/ }).textContent).toBe("查看 · 共用 0"));
  });

  it("folds the card's thin frame settings under 外框, closed until opened", () => {
    const onToggle = vi.fn();
    panel({ cardFontSize: 14, outline: { open: false, onToggle } });
    const toggle = screen.getByRole("button", { name: "外框" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledTimes(1);
    cleanup();
    panel({ cardFontSize: 14, outline: { open: true, onToggle } });
    expect(screen.getByRole("button", { name: "外框" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("keeps key releases from Excalidraw, which listens for them on the document", () => {
    const onDocumentKey = vi.fn();
    document.addEventListener("keyup", onDocumentKey);
    panel({ cardFontSize: 14 });
    for (const key of ["ArrowLeft", "Delete"]) fireEvent.keyUp(screen.getByRole("button", { name: "字體大小 小" }), { key });
    expect(onDocumentKey).not.toHaveBeenCalled();
    document.removeEventListener("keyup", onDocumentKey);
  });

  it("counts again after a save without blanking the count, and starts afresh for another element", async () => {
    calls.relations.mockResolvedValueOnce({ element: ok("x"), mentions: [], mentionedBy: [ok("a")], arrows: [] });
    const props = (elementId: string, refreshKey: number): Partial<Props> => ({ relations: { elementId, shareable: false, refreshKey, onOpen: () => {} } });
    const h = { onImageTitle: () => {}, onEmbedTitle: () => {}, onFontSize: () => {}, onAlign: () => {}, onColor: () => {} };
    const view = (p: Partial<Props>) => <CardSettingsPanel cardFontSize={null} cardAlign={null} stickySelected={false} {...h} {...p} />;
    const { rerender } = render(view(props("x", 1)));
    const button = () => screen.getByRole("button", { name: /關聯/ });
    await waitFor(() => expect(button().textContent).toBe("被提到 1"));
    let resolve!: (r: unknown) => void;
    calls.relations.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    rerender(view(props("x", 2)));
    expect(button().textContent).toBe("被提到 1");
    resolve({ element: ok("x"), mentions: [], mentionedBy: [ok("a"), ok("b")], arrows: [] });
    await waitFor(() => expect(button().textContent).toBe("被提到 2"));
    // another element: its own count, and a late answer for the first one is ignored
    let late!: (r: unknown) => void;
    calls.relations.mockReturnValueOnce(new Promise((r) => { late = r; }));
    rerender(view(props("x", 3)));
    calls.relations.mockResolvedValueOnce({ element: ok("y"), mentions: [], mentionedBy: [], arrows: [] });
    rerender(view(props("y", 3)));
    expect(button().textContent).toBe("被提到 …");
    await waitFor(() => expect(button().textContent).toBe("被提到 0"));
    late({ element: ok("x"), mentions: [], mentionedBy: [ok("a"), ok("b"), ok("c")], arrows: [] });
    await new Promise((r) => setTimeout(r, 0));
    expect(button().textContent).toBe("被提到 0");
  });
});
