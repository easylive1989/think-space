import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { TodoRecord } from "@think/shared";

const mocks = vi.hoisted(() => ({ changeTodo: vi.fn(), todoOfThread: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, ...mocks } };
});

import { ApiError } from "../src/api/client";
import { TodoBar, useThreadTodo } from "../src/ask/TodoBar";
import { onTodosChanged, todosChanged } from "../src/reader/todos-changed";

const todo = (more: Partial<TodoRecord> = {}): TodoRecord => ({ id: "a", text: "畫一張圖", state: "open", version: 1, createdAt: 1, updatedAt: 1, threadId: "t", ...more });
afterEach(() => { cleanup(); mocks.changeTodo.mockReset(); mocks.todoOfThread.mockReset(); });

// docs/superpowers/specs/2026-12-30-review-todos-design.md, Task 4
describe("the todo a conversation is on", () => {
  it("is done and undone with one press each, from the version shown, the list told", async () => {
    const heard = vi.fn();
    const off = onTodosChanged(heard);
    const onChanged = vi.fn();
    const done = todo({ state: "done", version: 2 });
    mocks.changeTodo.mockResolvedValueOnce(done).mockResolvedValueOnce(todo({ version: 3 }));
    const view = render(<TodoBar todo={todo()} onChanged={onChanged} onProblem={() => {}} />);
    const button = screen.getByRole("button", { name: "做完了" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(done));
    expect(mocks.changeTodo.mock.calls).toEqual([["a", { base: 1, state: "done" }]]);
    expect(heard).toHaveBeenCalledTimes(1);
    view.rerender(<TodoBar todo={done} onChanged={onChanged} onProblem={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "復原" }));
    await waitFor(() => expect(mocks.changeTodo).toHaveBeenLastCalledWith("a", { base: 2, state: "open" }));
    off();
  });

  it("changed elsewhere since: what is there is shown, and said", async () => {
    const [onChanged, onProblem] = [vi.fn(), vi.fn()];
    const current = todo({ state: "dropped", version: 2 });
    mocks.changeTodo.mockRejectedValueOnce(new ApiError(409, "conflict", { error: "conflict", current })).mockRejectedValueOnce(new ApiError(0, "network", null));
    render(<TodoBar todo={todo()} onChanged={onChanged} onProblem={onProblem} />);
    fireEvent.click(screen.getByRole("button", { name: "做完了" }));
    await waitFor(() => expect(onProblem).toHaveBeenLastCalledWith(expect.stringContaining("在別的地方改過了")));
    expect(onChanged).toHaveBeenCalledWith(current);
    fireEvent.click(screen.getByRole("button", { name: "做完了" }));
    await waitFor(() => expect(onProblem).toHaveBeenLastCalledWith("沒有存成功，請再試一次。"));
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("is only the conversation's own, read again as todos change", async () => {
    mocks.todoOfThread.mockImplementation(async (id: string) => (id === "t" ? todo() : null));
    const view = renderHook(({ id }: { id: string | null }) => useThreadTodo(id, true), { initialProps: { id: "t" as string | null } });
    await waitFor(() => expect(view.result.current[0]?.id).toBe("a"));
    mocks.todoOfThread.mockImplementation(async () => todo({ state: "done", version: 2 }));
    act(() => todosChanged());
    await waitFor(() => expect(view.result.current[0]?.state).toBe("done"));
    mocks.todoOfThread.mockImplementation(async () => null);
    view.rerender({ id: "other" });
    expect(view.result.current[0]).toBeNull();
    view.rerender({ id: null });
    expect(view.result.current[0]).toBeNull();
  });
});
