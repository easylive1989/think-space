import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AgentJob, AgentStart } from "@think/shared";

const mocks = vi.hoisted(() => ({
  agentOverview: vi.fn(async () => ({ threads: [] })), agentThread: vi.fn(async () => ({ jobs: [] })), startAgent: vi.fn(), aiThreads: vi.fn(async () => []),
  agentSettings: vi.fn(async () => ({})), listFolders: vi.fn(async () => []), listSpaces: vi.fn(async () => []), listEbooks: vi.fn(async () => []), todoOfThread: vi.fn(async () => null),
}));
const attach = vi.hoisted(() => ({ attachFiles: vi.fn(), dropPreviews: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, ...mocks } };
});
vi.mock("../src/settings/browser-keys", async (orig) => ({ ...(await orig<object>()), missingKeys: async () => [] }));
vi.mock("../src/reader/ai/attachments", () => attach);

import { ApiError } from "../src/api/client";
import { AskPage } from "../src/ask/AskPage";
import { closeAsk, openAsk, openTodo, useAskLaunch } from "../src/shell/ask-launch";
import { onTodosChanged } from "../src/reader/todos-changed";

const FIRST = (text: string) => `我想做這件事：${text}。先幫我拆出第一步。`;
function Page() {
  const launch = useAskLaunch();
  // (what the test before asked for is not this one's)
  const [before] = useState(launch.want);
  return <AskPage open={launch.open} want={launch.want === before ? null : launch.want} quote={launch.quote} here={null} onClose={closeAsk} onAnswered={() => {}} />;
}
const box = () => screen.getByRole("textbox", { name: "問題" }) as HTMLTextAreaElement;
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const send = () => act(async () => { fireEvent.click(screen.getByRole("button", { name: "送出" })); });
const start = (id: string, text: string) => act(async () => openTodo({ id, text, named: [] }));
const later = <T,>() => { let done!: (v: T) => void; const promise = new Promise<T>((r) => { done = r; }); return { promise, done }; };
const job = (threadId: string, text: string) => ({ id: `j-${threadId}`, threadId, text, reply: "好", status: "done", steps: [], files: [] }) as unknown as AgentJob;
const sent = (n: number) => mocks.startAgent.mock.calls[n]![2] as AgentStart;

beforeEach(async () => {
  localStorage.clear();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  render(<Page />);
  await act(async () => openAsk());
});
afterEach(() => { act(() => closeAsk()); cleanup(); mocks.startAgent.mockReset(); attach.attachFiles.mockReset(); });

// docs/superpowers/specs/2026-12-30-review-todos-design.md, Task 4: what is typed for one is never another's
describe("a todo's first message in the box", () => {
  it("waits to be sent; the question typed before it comes back", async () => {
    mocks.startAgent.mockResolvedValueOnce(job("t1", "x"));
    type("打到一半");
    await start("a", "畫圖。");
    expect(box().value).toBe(FIRST("畫圖"));
    expect(mocks.startAgent).not.toHaveBeenCalled();
    type("改過的第一句");
    // pressed again on the list: as it was left
    await start("a", "畫圖。");
    expect(box().value).toBe("改過的第一句");
    await send();
    expect(sent(0)).toMatchObject({ text: "改過的第一句", todo: "a" });
    await waitFor(() => expect(box().value).toBe("打到一半"));
  });

  it("is not wiped by a question still being sent, and goes on a conversation of its own", async () => {
    const slow = later<AgentJob>();
    mocks.startAgent.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(job("t2", "y"));
    type("一般的問題");
    await send();
    await start("a", "畫圖");
    await act(async () => slow.done(job("t1", "一般的問題")));
    expect(box().value).toBe(FIRST("畫圖"));
    await send();
    expect(sent(1)).toMatchObject({ todo: "a" });
    expect(sent(1).threadId).toBeUndefined();
    // the question was sent: it does not come back
    await waitFor(() => expect(box().value).toBe(""));
  });

  it("is not wiped by another todo's still being sent", async () => {
    const slow = later<AgentJob>();
    mocks.startAgent.mockReturnValueOnce(slow.promise);
    await start("a", "畫圖");
    await send();
    await start("b", "讀書");
    type("讀書的第一句");
    await act(async () => slow.done(job("t1", "x")));
    expect(box().value).toBe("讀書的第一句");
  });

  it("takes no file read for the question before it, which has it when it is back", async () => {
    const slow = later<unknown>();
    attach.attachFiles.mockReturnValueOnce(slow.promise);
    mocks.startAgent.mockResolvedValueOnce(job("t1", "x"));
    fireEvent.change(screen.getByLabelText("選擇要附的檔案"), { target: { files: [new File(["x"], "old.txt")] } });
    await start("a", "畫圖");
    await act(async () => slow.done({ files: [{ attachment: { kind: "text", name: "old.txt", data: "" } }], notices: [] }));
    expect(screen.queryByText("old.txt")).toBeNull();
    await send();
    expect(sent(0).files).toEqual([]);
    await screen.findByText("old.txt");
  });

  it("of one that has ended is not sent, and the list is told", async () => {
    const heard = vi.fn();
    const off = onTodosChanged(heard);
    mocks.startAgent.mockRejectedValueOnce(new ApiError(404, "not_found", null));
    await start("a", "畫圖");
    await send();
    expect((await screen.findByRole("alert")).textContent).toContain("已經結束或不在了");
    expect(box().value).toBe(FIRST("畫圖"));
    expect(heard).toHaveBeenCalled();
    off();
  });
});
