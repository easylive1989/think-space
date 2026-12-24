import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { HighlightItem } from "@think/shared";
import { useSpacePanel } from "../src/space-panel/use-space-panel";

const item = { highlight: { id: "h1", quote: "q", color: "yellow", where: "", version: 1, createdAt: 1, updatedAt: 1 }, label: "", placements: [] } as unknown as HighlightItem;

afterEach(() => { cleanup(); sessionStorage.clear(); localStorage.clear(); });

describe("useSpacePanel", () => {
  it("opens at the list, keeps its space for this tab, and forgets it once closed", () => {
    const { result, unmount } = renderHook(() => useSpacePanel());
    expect(result.current.open).toBe(false);
    act(() => result.current.toggle());
    expect([result.current.open, result.current.spaceId]).toEqual([true, null]);
    act(() => result.current.pick("sp1", "el1"));
    expect([result.current.spaceId, result.current.focus]).toEqual(["sp1", "el1"]);
    unmount();
    // another article or book read in this tab: the same space, beside it
    const again = renderHook(() => useSpacePanel()).result;
    expect([again.current.open, again.current.spaceId]).toEqual([true, "sp1"]);
    act(() => again.current.toggle());
    expect(again.current.open).toBe(false);
    // opened again: at the space last opened, not the list
    act(() => again.current.toggle());
    expect([again.current.open, again.current.spaceId]).toEqual([true, "sp1"]);
  });

  it("opens at the space last opened, in another tab too; at the list the first time", () => {
    const first = renderHook(() => useSpacePanel()).result;
    act(() => first.current.toggle());
    expect(first.current.spaceId).toBeNull();
    act(() => first.current.pick("sp2"));
    // 換 space shows the list, which forgets nothing
    act(() => first.current.pick(null));
    act(() => first.current.close());
    sessionStorage.clear();
    const other = renderHook(() => useSpacePanel()).result;
    expect(other.current.open).toBe(false);
    act(() => other.current.toggle());
    expect([other.current.open, other.current.spaceId]).toEqual([true, "sp2"]);
  });

  it("keeps its width on this device once dragged", () => {
    const { result } = renderHook(() => useSpacePanel());
    act(() => result.current.setWidth(600, false));
    expect(result.current.width).toBe(600);
    expect(renderHook(() => useSpacePanel()).result.current.width).toBe(520);
    act(() => result.current.setWidth(640, true));
    expect(renderHook(() => useSpacePanel()).result.current.width).toBe(640);
  });

  it("offers 放進白板 only while a space's canvas that holds highlights is open in it, 放進文章 for an article", () => {
    const { result } = renderHook(() => useSpacePanel());
    const none = () => {
      expect(result.current.panelTakes()).toBeNull();
      expect(result.current.sendToPanel(item)).toBeNull();
    };
    none();
    act(() => result.current.pick("sp1"));
    // still loading: no canvas yet
    none();
    // its control set, Excalidraw not drawn yet
    result.current.control.current = { ready: () => false, placeHighlight: vi.fn(), mayLeave: async () => true };
    none();
    // a mind map open in it: it holds no highlights
    result.current.control.current = { ready: () => true, mayLeave: async () => true };
    none();
    result.current.control.current = { ready: () => true, placeHighlight: vi.fn(), mayLeave: async () => true };
    expect(result.current.panelTakes()).toBe("board");
    // an article read there; edited, it takes nothing
    let editing = false;
    const putInArticle = vi.fn().mockResolvedValue(true);
    result.current.control.current = { ready: () => !editing, putInArticle, mayLeave: async () => true };
    expect(result.current.panelTakes()).toBe("article");
    editing = true;
    none();
  });

  it("puts the highlight straight into the article read in it", async () => {
    const { result } = renderHook(() => useSpacePanel());
    act(() => result.current.pickArticle("a1"));
    const putInArticle = vi.fn().mockResolvedValue(true);
    result.current.control.current = { ready: () => true, putInArticle, mayLeave: async () => true };
    await expect(result.current.sendToPanel(item)).resolves.toBe(item);
    expect(putInArticle).toHaveBeenCalledWith(item);
  });

  it("closes, or shows another space, only once the canvas open in it may be left", async () => {
    const { result } = renderHook(() => useSpacePanel());
    act(() => result.current.pick("sp1"));
    let answer = false;
    const mayLeave = vi.fn(async () => answer);
    result.current.control.current = { ready: () => true, placeHighlight: vi.fn(), mayLeave };
    await act(async () => result.current.close());
    expect([result.current.open, result.current.spaceId]).toEqual([true, "sp1"]);
    await act(async () => result.current.pick(null));
    expect(result.current.spaceId).toBe("sp1");
    answer = true;
    await act(async () => result.current.pick("sp2"));
    expect(result.current.spaceId).toBe("sp2");
    await act(async () => result.current.close());
    expect(result.current.open).toBe(false);
    expect(mayLeave).toHaveBeenCalledTimes(4);
  });

  it("puts the highlight straight into the open space, making selected words one in yellow first", async () => {
    const { result } = renderHook(() => useSpacePanel());
    act(() => result.current.pick("sp1"));
    const placeHighlight = vi.fn().mockResolvedValue(true);
    result.current.control.current = { ready: () => true, placeHighlight, mayLeave: async () => true };
    await expect(result.current.sendToPanel(item)).resolves.toBe(item);
    const make = vi.fn().mockResolvedValue(item);
    await expect(result.current.sendToPanel(make)).resolves.toBe(item);
    expect(make).toHaveBeenCalledWith("yellow");
    expect(placeHighlight).toHaveBeenCalledTimes(2);
    placeHighlight.mockResolvedValue(false);
    await expect(result.current.sendToPanel(item)).resolves.toBeNull();
    await expect(result.current.sendToPanel(vi.fn().mockRejectedValue(new Error("no")))).rejects.toThrow("no");
  });
});
