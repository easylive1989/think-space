import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ progress: vi.fn(), start: vi.fn(), cancel: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, transcriptionProgress: mocks.progress, transcribeArticle: mocks.start, cancelTranscription: mocks.cancel } };
});

import { useArticleTranscription } from "../src/reader/use-transcription";
import { ApiError } from "../src/api/client";

afterEach(() => {
  cleanup();
  for (const m of Object.values(mocks)) m.mockReset();
});

describe("useArticleTranscription", () => {
  it("keeps a run just started when what was asked as the episode opened answers late", async () => {
    let answer!: (p: unknown) => void;
    mocks.progress.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    mocks.start.mockResolvedValue({ state: "queued" });
    const { result } = renderHook(() => useArticleTranscription("a", () => {}));
    await act(async () => { expect(await result.current.start()).toBe("started"); });
    expect(result.current.progress).toEqual({ state: "queued" });
    await act(async () => { answer({ state: "idle" }); await Promise.resolve(); });
    await waitFor(() => expect(result.current.progress).toEqual({ state: "queued" }));
  });

  it("reads the article again once a run it watched ended, and says why one was refused", async () => {
    vi.useFakeTimers();
    try {
      const onFinished = vi.fn();
      mocks.progress.mockResolvedValueOnce({ state: "running" }).mockResolvedValue({ state: "idle" });
      const { result } = renderHook(() => useArticleTranscription("a", onFinished));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect([result.current.running, onFinished.mock.calls.length]).toEqual([true, 0]);
      await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
      expect([result.current.running, onFinished.mock.calls.length]).toEqual([false, 1]);
      mocks.start.mockRejectedValueOnce(new ApiError(409, "has_transcript", {}));
      mocks.start.mockRejectedValueOnce(new ApiError(500, "something_else", {}));
      await act(async () => { expect(await result.current.start()).toBe("has_transcript"); });
      await act(async () => { expect(await result.current.start()).toBe("error"); });
    } finally {
      vi.useRealTimers();
    }
  });
});
