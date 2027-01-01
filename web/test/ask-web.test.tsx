import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { AgentJob, AgentStart, AgentThread } from "@think/shared";

const mocks = vi.hoisted(() => ({
  agentOverview: vi.fn(), agentThread: vi.fn(), startAgent: vi.fn(), aiThreads: vi.fn(async () => []), agentSettings: vi.fn(async () => ({})),
  listFolders: vi.fn(async () => []), listSpaces: vi.fn(async () => []), listEbooks: vi.fn(async () => []), todoOfThread: vi.fn(async () => null),
}));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, ...mocks } };
});
vi.mock("../src/settings/browser-keys", async (orig) => ({ ...(await orig<object>()), missingKeys: async () => [] }));

import { AskPage } from "../src/ask/AskPage";
import { closeAsk, openAsk, useAskLaunch } from "../src/shell/ask-launch";
import { keepWebChoice, lastSentWeb, readWebChoices } from "../src/ask/web-choice";

function Page() {
  const launch = useAskLaunch();
  const [before] = useState(launch.want);
  return <AskPage open={launch.open} want={launch.want === before ? null : launch.want} quote={launch.quote} here={null} onClose={closeAsk} onAnswered={() => {}} />;
}
const job = (threadId: string, n: number, more: Partial<AgentJob> = {}) =>
  ({ id: `${threadId}-${n}`, threadId, createdAt: n, text: "問", reply: "好", status: "done", steps: [], changes: [], files: 0, ...more }) as AgentJob;
/** what the server has */
let kept: Record<string, AgentJob[]>;
const globe = () => screen.getByRole("button", { name: "搜尋網路" });
const on = () => globe().getAttribute("aria-pressed") === "true";
const press = () => fireEvent.click(globe());
const say = async () => {
  fireEvent.change(screen.getByRole("textbox", { name: "問題" }), { target: { value: "問" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "送出" })); });
};
const reopen = async () => { await act(async () => closeAsk()); await act(async () => openAsk()); };
/** the page (again), its dialog opened on a conversation */
const show = async (id?: string) => { render(<Page />); await act(async () => openAsk(id)); };
const fresh = () => act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "＋ 新問題" })[0]!); });
const sent = () => mocks.startAgent.mock.calls.at(-1)![2] as AgentStart;

beforeEach(() => {
  localStorage.clear();
  kept = {};
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  mocks.agentOverview.mockImplementation(async () => ({ threads: Object.keys(kept).map((id) => ({ id, title: id, createdAt: 1, updatedAt: 1 }) as AgentThread) }));
  mocks.agentThread.mockImplementation(async (_s: string, _i: string, id: string) => ({ jobs: kept[id] ?? [] }));
  mocks.startAgent.mockImplementation(async (_s: string, _i: string, start: AgentStart) => {
    const id = start.threadId ?? "new";
    const made = job(id, (kept[id]?.length ?? 0) + 1, start.webSearch ? { webSearch: true } : {});
    (kept[id] ??= []).push(made);
    return made;
  });
});
afterEach(() => { act(() => closeAsk()); cleanup(); vi.clearAllMocks(); });

describe("搜尋網路 stays with its conversation", () => {
  it("used once, it is on when the dialog opens again, and on the next page", async () => {
    await show();
    expect(on()).toBe(false);
    press();
    await say();
    expect(sent().webSearch).toBe(true);
    await reopen();
    expect(on()).toBe(true);
    await say();
    expect(sent()).toMatchObject({ threadId: "new", webSearch: true });
    cleanup();
    await show("new");
    expect(on()).toBe(true);
  });

  it("turned off and nothing sent, it stays off; what is sent then says so", async () => {
    kept = { a: [job("a", 1, { webSearch: true })] };
    await show("a");
    expect(on()).toBe(true);
    press();
    await reopen();
    expect(on()).toBe(false);
    cleanup();
    await show("a");
    expect(on()).toBe(false);
    await say();
    expect(sent().webSearch).toBeUndefined();
    expect(readWebChoices()).toEqual({});
    await reopen();
    expect(on()).toBe(false);
  });

  it("each conversation has its own; a new one starts off", async () => {
    kept = { a: [job("a", 1, { webSearch: true })], b: [job("b", 1)] };
    await show("a");
    expect(on()).toBe(true);
    await act(async () => openAsk("b"));
    expect(on()).toBe(false);
    await act(async () => openAsk("a"));
    expect(on()).toBe(true);
    await fresh();
    expect(on()).toBe(false);
    press();
    await reopen();
    expect(on()).toBe(false);
  });

  it("pressed while a message is on its way: the press is for the next one", async () => {
    await show();
    press();
    let answer!: (j: AgentJob) => void;
    mocks.startAgent.mockImplementationOnce(() => new Promise<AgentJob>((r) => { answer = r; }));
    await say();
    press();
    await act(async () => closeAsk());
    await act(async () => { kept.new = [job("new", 1, { webSearch: true })]; answer(kept.new[0]!); });
    await act(async () => openAsk());
    expect(on()).toBe(false);
  });

  it("sent before the conversation is read: as its last message was", async () => {
    kept = { a: [job("a", 1, { webSearch: true })] };
    let read!: () => void;
    mocks.agentThread.mockImplementationOnce(() => new Promise((r) => { read = () => r({ jobs: kept.a! }); }));
    await show("a");
    await say();
    expect(sent()).toMatchObject({ threadId: "a", webSearch: true });
    await act(async () => read());
  });
});

describe("what is kept of it", () => {
  it("a hundred presses at most, the oldest gone; anything else there is not read", () => {
    for (let i = 0; i < 101; i++) keepWebChoice(`t${i}`, true);
    expect(Object.keys(readWebChoices())).toHaveLength(100);
    expect(readWebChoices().t0).toBeUndefined();
    localStorage.setItem("think.askWeb", '{"a":"yes","b":false}');
    expect(readWebChoices()).toEqual({ b: false });
    localStorage.setItem("think.askWeb", "[");
    expect(readWebChoices()).toEqual({});
  });
  it("a proposal from outside says nothing of it", () => {
    expect(lastSentWeb([job("a", 1, { webSearch: true }), job("a", 2, { source: "CLI" })], "a")).toBe(true);
    expect(lastSentWeb([job("a", 1, { webSearch: true })], "b")).toBe(false);
  });
});
