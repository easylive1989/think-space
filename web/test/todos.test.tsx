import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Route, Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import type { TodoRecord } from "@think/shared";

const mocks = vi.hoisted(() => ({
  listFeeds: vi.fn(async () => []), inbox: vi.fn(async () => []), listFeedGroups: vi.fn(async () => []), inboxSources: vi.fn(async () => []), listFolders: vi.fn(async () => []),
  todos: vi.fn(), endedTodos: vi.fn(), addTodo: vi.fn(), changeTodo: vi.fn(),
}));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, ...mocks } };
});
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: true, loading: false, logout: async () => {} }) }));

import { InboxPage } from "../src/reader/InboxPage";
import { ApiError } from "../src/api/client";
import { forgetKept } from "../src/ui/kept";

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
});
