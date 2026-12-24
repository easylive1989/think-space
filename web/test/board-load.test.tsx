import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { ApiError } from "../src/api/client";
import { boardKindHint } from "../src/pages/board-kinds";
import { useBoardLoad } from "../src/pages/board-load";

const getElements = vi.hoisted(() => vi.fn());
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, getElements } };
});

const board = (id: string, kind?: "mindmap") => ({
  space: { id, name: "地圖", createdAt: 0, updatedAt: 0, ...(kind ? { kind } : {}) },
  elements: [], revision: 1, cardRevision: 0, sharedCards: {},
});

afterEach(() => { cleanup(); getElements.mockReset(); });

describe("useBoardLoad", () => {
  it("reads the board, and notes its kind for the next time it is opened", async () => {
    getElements.mockResolvedValue(board("mm1", "mindmap"));
    const { result } = renderHook(() => useBoardLoad("mm1"));
    expect(result.current.state).toBe("loading");
    await waitFor(() => expect(result.current.state).toBe("ready"));
    expect(result.current.state === "ready" && result.current.data.space.id).toBe("mm1");
    expect(getElements).toHaveBeenCalledWith("mm1");
    expect(boardKindHint("mm1")).toBe("mindmap");
  });

  it("a board not there, or not read", async () => {
    getElements.mockRejectedValueOnce(new ApiError(404, "not_found", null));
    const gone = renderHook(() => useBoardLoad("x1"));
    await waitFor(() => expect(gone.result.current.state).toBe("notfound"));
    getElements.mockRejectedValueOnce(new Error("down"));
    const failed = renderHook(() => useBoardLoad("x2"));
    await waitFor(() => expect(failed.result.current.state).toBe("error"));
  });

  it("another board is read afresh: the one before is not shown meanwhile, nor after", async () => {
    let answer!: (b: unknown) => void;
    getElements.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    getElements.mockResolvedValueOnce(board("b2"));
    const { result, rerender } = renderHook(({ id }) => useBoardLoad(id), { initialProps: { id: "b1" } });
    rerender({ id: "b2" });
    await waitFor(() => expect(result.current.state).toBe("ready"));
    answer(board("b1"));
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.state === "ready" && result.current.data.space.id).toBe("b2");
  });
});
