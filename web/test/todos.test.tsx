import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { Route, Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import type { TodoRecord } from "@think/shared";

const mocks = vi.hoisted(() => ({
  listFeeds: vi.fn(async () => []), inbox: vi.fn(async () => []), listFeedGroups: vi.fn(async () => []), inboxSources: vi.fn(async () => []), listFolders: vi.fn(async () => []),
  lookup: vi.fn(async (ids: string[]) => ids.map((id) => (id === "gone" ? { status: "deleted", id } : { status: "ok", kind: "article", id, label: "慢慢讀", folderPath: "" }))),
  todos: vi.fn(), endedTodos: vi.fn(), addTodo: vi.fn(), changeTodo: vi.fn(),
}));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, ...mocks } };
});
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: true, loading: false, logout: async () => {} }) }));

import { closeAsk, useAskLaunch } from "../src/shell/ask-launch";
import { InboxPage } from "../src/reader/InboxPage";
import { ApiError } from "../src/api/client";
import { forgetKept } from "../src/ui/kept";
import { todosChanged } from "../src/reader/todos-changed";

const todo = (id: string, text: string, more: Partial<TodoRecord> = {}): TodoRecord =>
  ({ id, text, state: "open", version: 1, createdAt: Date.now(), updatedAt: Date.now(), ...more });
function open(path = "/inbox/todos") {
  const at = memoryLocation({ path, record: true });
  render(<Router hook={at.hook} searchHook={at.searchHook}><Route path="/inbox/:feedId?">{(params) => <InboxPage params={params} />}</Route></Router>);
  return at;
}
const card = (text: string) => screen.getByText(text).closest("li")!;
const press = (within_: HTMLElement, name: string) => fireEvent.click(within(within_).getByRole("button", { name }));

beforeEach(() => {
  mocks.todos.mockResolvedValue([todo("b", "乙"), todo("a", "甲")]);
  mocks.endedTodos.mockResolvedValue([]);
});
afterEach(() => { cleanup(); forgetKept(); for (const m of [mocks.todos, mocks.endedTodos, mocks.addTodo, mocks.changeTodo]) m.mockReset(); });

describe("待辦", () => {
  it("is the first row of the inbox's side column, with how many are to be done", async () => {
    open("/inbox");
    const row = await screen.findByRole("link", { name: /^待辦/ });
    await waitFor(() => expect(row.textContent).toContain("2"));
    expect(row.closest("ul")!.querySelector("a")).toBe(row);
    expect(row.getAttribute("aria-current")).toBeNull();
    fireEvent.click(row);
    await screen.findByRole("heading", { name: "待辦" });
    expect(screen.getByRole("link", { name: /^待辦/ }).getAttribute("aria-current")).toBe("page");
    expect(screen.getAllByRole("link", { name: /^全部/ })[0]!.getAttribute("aria-current")).toBeNull();
  });

  it("adds one at the top, and keeps the words when it could not be added", async () => {
    open();
    await screen.findByText("甲");
    const input = screen.getByRole("textbox") as HTMLInputElement;
    const add = screen.getByRole("button", { name: "新增" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    mocks.addTodo.mockRejectedValueOnce(new ApiError(0, "network", null)).mockResolvedValueOnce(todo("c", "丙", { createdAt: Date.now() + 10 }));
    fireEvent.change(input, { target: { value: "丙" } });
    fireEvent.submit(input.closest("form")!);
    await screen.findByRole("alert");
    expect(input.value).toBe("丙");
    fireEvent.submit(input.closest("form")!);
    await screen.findByText("丙");
    expect(input.value).toBe("");
    expect([...document.querySelectorAll(".todo-text")].map((e) => e.textContent)).toEqual(["丙", "乙", "甲"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ends one, which 復原 brings back", async () => {
    open();
    await screen.findByText("甲");
    mocks.changeTodo.mockResolvedValueOnce(todo("a", "甲", { state: "done", version: 2, endedAt: 5 }));
    press(card("甲"), "做完了");
    const said = await screen.findByRole("status");
    expect(said.textContent).toContain("甲");
    expect(mocks.changeTodo).toHaveBeenCalledWith("a", { base: 1, state: "done" });
    expect(document.querySelectorAll(".inbox-item")).toHaveLength(1);
    mocks.changeTodo.mockResolvedValueOnce(todo("a", "甲", { version: 3, createdAt: 1 }));
    press(said, "復原");
    await waitFor(() => expect(document.querySelectorAll(".inbox-item")).toHaveLength(2));
    expect(mocks.changeTodo).toHaveBeenLastCalledWith("a", { base: 2, state: "open" });
  });

  it("says so when another tab changed it first, and shows what is there", async () => {
    open();
    await screen.findByText("甲");
    mocks.changeTodo.mockRejectedValueOnce(new ApiError(409, "conflict", { error: "conflict", current: todo("a", "甲", { state: "dropped", version: 2, endedAt: 5 }) }));
    press(card("甲"), "做完了");
    const said = await screen.findByRole("alert");
    expect(said.textContent).toContain("甲");
    expect(document.querySelectorAll(".inbox-item")).toHaveLength(1);
  });

  it("lists what ended, with a word on what came of it", async () => {
    mocks.endedTodos.mockResolvedValue([todo("d", "做好的", { state: "done", version: 2, endedAt: new Date(2026, 11, 29, 12).getTime() }), todo("e", "放掉的", { state: "dropped", version: 2, endedAt: 1, result: "以前寫的" })]);
    open("/inbox/todos?show=ended");
    await screen.findByText("做好的");
    expect(card("做好的").textContent).toContain("做完了 · 12/29");
    expect(card("放掉的").textContent).toContain("不做了");
    expect(card("放掉的").textContent).not.toContain("以前寫的");
    press(card("做好的"), "留一句結果");
    const input = within(card("做好的")).getByRole("textbox");
    fireEvent.change(input, { target: { value: "三個框就夠" } });
    mocks.changeTodo.mockResolvedValueOnce(todo("d", "做好的", { state: "done", version: 3, endedAt: 9, result: "三個框就夠" }));
    fireEvent.submit(input.closest("form")!);
    await screen.findByText("三個框就夠");
    expect(mocks.changeTodo).toHaveBeenCalledWith("d", { base: 2, result: "三個框就夠" });
    expect(within(card("做好的")).queryByRole("textbox")).toBeNull();
  });

  const doneD = (more: Partial<TodoRecord> = {}) => todo("d", "做好的", { state: "done", version: 2, endedAt: 5, ...more });
  async function writeResult(words: string) {
    mocks.endedTodos.mockResolvedValue([doneD()]);
    open("/inbox/todos?show=ended");
    await screen.findByText("做好的");
    press(card("做好的"), "留一句結果");
    const input = within(card("做好的")).getByRole("textbox") as HTMLInputElement;
    fireEvent.change(input, { target: { value: words } });
    return input;
  }

  it("shows a result written elsewhere meanwhile before it is written over", async () => {
    const input = await writeResult("我的");
    // read again meanwhile: the version it was opened at still goes with it
    mocks.endedTodos.mockResolvedValue([doneD({ version: 3, result: "別的分頁寫的" })]);
    fireEvent(document, new Event("visibilitychange"));
    await screen.findByText("別的分頁寫的");
    mocks.changeTodo.mockRejectedValueOnce(new ApiError(409, "conflict", { error: "conflict", current: doneD({ version: 3, result: "別的分頁寫的" }) }));
    fireEvent.submit(input.closest("form")!);
    await screen.findByRole("alert");
    expect(mocks.changeTodo).toHaveBeenLastCalledWith("d", { base: 2, result: "我的" });
    expect(card("做好的").textContent).toContain("別的分頁寫的");
    expect(input.value).toBe("我的");
    mocks.changeTodo.mockResolvedValueOnce(doneD({ version: 4, result: "我的" }));
    fireEvent.submit(input.closest("form")!);
    await screen.findByText("我的");
    expect(mocks.changeTodo).toHaveBeenLastCalledWith("d", { base: 3, result: "我的" });
  });

  it("says the result that has nowhere to go, when it was brought back elsewhere", async () => {
    const input = await writeResult("寫到一半的");
    mocks.changeTodo.mockRejectedValueOnce(new ApiError(409, "conflict", { error: "conflict", current: todo("d", "做好的", { version: 3 }) }));
    fireEvent.submit(input.closest("form")!);
    expect((await screen.findByRole("alert")).textContent).toContain("寫到一半的");
  });

  it("keeps what is typed while the one before is still being added", async () => {
    open();
    await screen.findByText("甲");
    const input = screen.getByRole("textbox") as HTMLInputElement;
    let answer!: (todo: TodoRecord) => void;
    mocks.addTodo.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    fireEvent.change(input, { target: { value: "丙" } });
    fireEvent.submit(input.closest("form")!);
    fireEvent.change(input, { target: { value: "丁" } });
    answer(todo("c", "丙"));
    await screen.findByText("丙");
    expect(input.value).toBe("丁");
  });

  it("reads the list again once one is added after it could not be read", async () => {
    mocks.todos.mockRejectedValueOnce(new ApiError(500, "internal", null));
    open();
    await screen.findByText("待辦載入失敗，請稍後再試");
    mocks.addTodo.mockResolvedValueOnce(todo("a", "甲"));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "甲" } });
    fireEvent.submit(input.closest("form")!);
    await screen.findByText("甲");
    expect(screen.queryByText("待辦載入失敗，請稍後再試")).toBeNull();
  });

  it("moves the focus on as a card goes, and to the one 復原 brings back", async () => {
    open();
    await screen.findByText("甲");
    const button = within(card("乙")).getByRole("button", { name: "做完了" });
    button.focus();
    mocks.changeTodo.mockResolvedValueOnce(todo("b", "乙", { state: "done", version: 2, endedAt: 5 }));
    fireEvent.click(button);
    const undo = within(await screen.findByRole("status")).getByRole("button", { name: "復原" });
    await waitFor(() => expect(card("甲").contains(document.activeElement)).toBe(true));
    undo.focus();
    mocks.changeTodo.mockResolvedValueOnce(todo("b", "乙", { version: 3 }));
    fireEvent.click(undo);
    await screen.findByText("乙");
    expect(card("乙").contains(document.activeElement)).toBe(true);
  });

  it("does not bring back what was just ended when a list read before it answers late", async () => {
    let answer!: (list: TodoRecord[]) => void;
    open();
    await screen.findByText("甲");
    mocks.todos.mockReturnValueOnce(new Promise((r) => { answer = r; })).mockResolvedValue([todo("b", "乙")]);
    fireEvent(document, new Event("visibilitychange"));
    mocks.changeTodo.mockResolvedValueOnce(todo("a", "甲", { state: "done", version: 2, endedAt: 5 }));
    press(card("甲"), "做完了");
    await waitFor(() => expect(document.querySelectorAll(".inbox-item")).toHaveLength(1));
    answer([todo("b", "乙"), todo("a", "甲")]);
    await waitFor(() => expect(mocks.todos).toHaveBeenCalledTimes(3));
    expect(document.querySelectorAll(".inbox-item")).toHaveLength(1);
  });

  it("says there is nothing yet, or that it could not be read", async () => {
    mocks.todos.mockResolvedValue([]);
    open();
    await screen.findByText("現在沒有待辦");
    cleanup(); forgetKept();
    mocks.todos.mockRejectedValue(new ApiError(500, "internal", null));
    open();
    await screen.findByText("待辦載入失敗，請稍後再試");
  });

  it("says which review one is from, to open, and what it was about while that is there", async () => {
    mocks.todos.mockResolvedValue([todo("a", "甲", { day: "2026-12-29", sourceId: "art" }), todo("b", "乙", { day: "2026-12-28", sourceId: "gone" }), todo("c", "丙")]);
    open();
    await screen.findByText("甲");
    expect((await within(card("甲")).findByRole("link", { name: "慢慢讀" })).getAttribute("href")).toBe("/read/art");
    const launch = renderHook(() => useAskLaunch());
    act(() => press(card("甲"), "12/29 的回顧"));
    // only looked at: a review deleted since is not begun by itself
    expect(launch.result.current).toMatchObject({ open: true, want: { scope: "review", scopeId: "2026-12-29", look: true } });
    act(() => closeAsk());
    expect(within(card("乙")).queryByRole("link")).toBeNull();
    expect(within(card("丙")).queryByRole("button", { name: /回顧/ })).toBeNull();
  });

  it("reads the list again when some were added from a review", async () => {
    open();
    await screen.findByText("甲");
    mocks.todos.mockResolvedValue([todo("c", "丙"), todo("a", "甲")]);
    act(() => todosChanged());
    await screen.findByText("丙");
  });

  it("opens 問 AI on it with what it was about, or the conversation it has, with the notes that came of it", async () => {
    mocks.todos.mockResolvedValue([todo("b", "乙", { sourceId: "s", noteIds: ["n", "gone"], threadId: "t1" }), todo("a", "甲", { sourceId: "s" })]);
    open();
    await screen.findByText("甲");
    const { result } = renderHook(() => useAskLaunch());
    await waitFor(() => expect(within(card("乙")).getAllByRole("link")).toHaveLength(2));
    expect(card("乙").textContent).toContain("做到一半");
    expect(card("甲").textContent).not.toContain("做到一半");
    press(card("甲"), "和 AI 一起做");
    expect(result.current).toMatchObject({ open: true, want: { threadId: "", todo: { id: "a", text: "甲", named: [{ id: "s", label: "慢慢讀" }] } } });
    act(() => closeAsk());
    press(card("乙"), "接著做");
    expect(result.current).toMatchObject({ open: true, want: { threadId: "t1" } });
    expect(result.current.want?.todo).toBeUndefined();
    act(() => closeAsk());
  });
});
