import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ progress: vi.fn(), start: vi.fn(), cancel: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, transcriptionProgress: mocks.progress, transcribeArticle: mocks.start, cancelTranscription: mocks.cancel } };
});

import { useArticleTranscription } from "../src/reader/use-transcription";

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
});
