import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentJob, AgentThread } from "@think/shared";

const server = vi.hoisted(() => ({ jobs: [] as unknown[], threads: [] as unknown[] }));
vi.mock("../src/api/client", () => ({
  api: {
    agentOverview: async () => ({ threads: server.threads, waiting: undefined }),
    agentThread: async () => ({ jobs: server.jobs }),
  },
}));
vi.mock("../src/shell/proposals", () => ({ refreshProposals: () => {} }));

import { useAgent } from "../src/ai/use-agent";

const job = (changes: number): AgentJob => ({
  id: "j1", threadId: "t1", status: "done", createdAt: Date.now(), changes: Array.from({ length: changes }, () => ({ ids: ["e1"] })),
} as unknown as AgentJob);

describe("useAgent's recheck", () => {
  beforeEach(() => {
    server.threads = [{ id: "t1" } as AgentThread];
    server.jobs = [job(0)];
  });

  it("waits for a write the page is still putting on, even when another read told the page of it first", async () => {
    let shown!: () => void;
    const onWrote = vi.fn(() => new Promise<void>((done) => { shown = done; }));
    const { result } = renderHook(() => useAgent("space", "s1", { open: true, onWrote }));
    await waitFor(() => expect(result.current.threadId).toBe("t1"));

    // the message wrote; one read tells the page, which starts to fetch what was written
    server.jobs = [job(1)];
    let first!: Promise<void>;
    act(() => { first = result.current.recheck(); });
    await waitFor(() => expect(onWrote).toHaveBeenCalledTimes(1));

    // the revision poll asks meanwhile: it is answered only once the page shows the write
    let answered = false;
    let second!: Promise<void>;
    act(() => { second = result.current.recheck().then(() => { answered = true; }); });
    await new Promise((r) => setTimeout(r, 30));
    expect(answered).toBe(false);
    expect(onWrote).toHaveBeenCalledTimes(1);

    await act(async () => { shown(); await first; await second; });
    expect(answered).toBe(true);
  });
});

describe("useAgent's opening", () => {
  it("says a conversation picked is being read until its messages are there", async () => {
    server.threads = [{ id: "t1" } as AgentThread];
    server.jobs = [job(0)];
    const { result } = renderHook(() => useAgent("space", "s1", { open: true, onWrote: () => {} }));
    expect(result.current.opening).toBe(true);
    await waitFor(() => expect(result.current.jobs).toHaveLength(1));
    expect(result.current.opening).toBe(false);
    let picked!: Promise<void>;
    act(() => { picked = result.current.pick("t2"); });
    expect(result.current.jobs).toEqual([]);
    expect(result.current.opening).toBe(true);
    await act(async () => { await picked; });
    expect(result.current.opening).toBe(false);
  });

  it("a new conversation has nothing to read", async () => {
    server.threads = [];
    const { result } = renderHook(() => useAgent("ask", "ask", { open: true, onWrote: () => {}, first: null }));
    expect(result.current.opening).toBe(false);
    await waitFor(() => expect(result.current.threads).toEqual([]));
    expect(result.current.opening).toBe(false);
  });
});
