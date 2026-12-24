import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ElementSummary } from "@think/shared";
import { BoardCardView } from "../src/canvas/BoardCardView";
import { createMentionResolver } from "../src/cards/mention-resolver";

afterEach(cleanup);
const flush = () => act(() => new Promise((r) => setTimeout(r, 5)));
const resolverOf = (answers: Record<string, ElementSummary>) =>
  createMentionResolver({ lookup: async (ids) => ids.map((id) => answers[id] ?? { status: "private", id }), setTimer: (fn) => setTimeout(fn, 0) });
const space = (id: string, label: string, coverFileId?: string): ElementSummary =>
  ({ status: "ok", id, spaceId: id, spaceName: label, kind: "space", label, ...(coverFileId ? { coverFileId } : {}) });

describe("BoardCardView (白板卡)", () => {
  it("shows its space's name and uploaded cover, and opens the space from its name", async () => {
    const onOpen = vi.fn();
    const { container } = render(<BoardCardView spaceId="x1" onOpen={onOpen} resolver={resolverOf({ x1: space("x1", "讀書會", "F".repeat(22)) })} />);
    await flush();
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe(`/api/files/${"F".repeat(22)}/thumb`);
    expect(img.getAttribute("loading")).toBe("lazy");
    fireEvent.click(screen.getByRole("button", { name: "打開白板「讀書會」" }));
    expect(onOpen).toHaveBeenCalledWith("x1");
  });

  it("draws the bookshelf's coloured cover for a space with no picture", async () => {
    const { container } = render(<BoardCardView spaceId="x1" onOpen={() => {}} resolver={resolverOf({ x1: space("x1", "讀書會") })} />);
    await flush();
    expect(container.querySelector("img")).toBeNull();
    expect((container.querySelector(".board-cover") as HTMLElement).style.background).not.toBe("");
    expect(screen.getByText("讀書會")).toBeTruthy();
  });

  it("names the board's kind: 白板 for a free board, 心智圖 for a mind map", async () => {
    const { container } = render(<BoardCardView spaceId="m1" onOpen={() => {}}
      resolver={resolverOf({ m1: { ...space("m1", "讀書計畫"), boardKind: "mindmap" } as ElementSummary, f1: space("f1", "白板一") })} />);
    await flush();
    expect(container.querySelector(".board-kind")!.textContent).toBe("心智圖");
    cleanup();
    const free = render(<BoardCardView spaceId="f1" onOpen={() => {}} resolver={resolverOf({ f1: space("f1", "白板一") })} />);
    await flush();
    expect(free.container.querySelector(".board-kind")!.textContent).toBe("白板");
  });

  it("reads 已刪除的白板 for a deleted space, and opens nothing", async () => {
    const onOpen = vi.fn();
    render(<BoardCardView spaceId="x1" onOpen={onOpen} resolver={resolverOf({ x1: { status: "deleted", id: "x1" } })} />);
    await flush();
    expect(screen.getByText("已刪除的白板")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("reads 找不到這個白板 for a space the viewer cannot see, exactly as for one that never was", async () => {
    const a = render(<BoardCardView spaceId="hidden1" onOpen={() => {}} resolver={resolverOf({})} />);
    await flush();
    const hidden = a.container.innerHTML;
    cleanup();
    const b = render(<BoardCardView spaceId="nothing" onOpen={() => {}} resolver={resolverOf({})} />);
    await flush();
    expect(hidden).toContain("找不到這個白板");
    expect(b.container.innerHTML).toBe(hidden);
  });
});
