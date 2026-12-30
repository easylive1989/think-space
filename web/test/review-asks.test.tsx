import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReviewAsk, TodoRecord } from "@think/shared";

const mocks = vi.hoisted(() => ({ answerReviewAsk: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, ...mocks } };
});

import { ApiError } from "../src/api/client";
import { ReviewAsks } from "../src/ask/ReviewAsks";
import { onTodosChanged } from "../src/reader/todos-changed";

const todo = (id: string, text: string, more: Partial<TodoRecord> = {}): TodoRecord =>
  ({ id, text, state: "open", version: 1, createdAt: Date.now() - 86400_000, updatedAt: 1, ...more });
function show(asks: ReviewAsk[]) {
  const onAnswered = vi.fn();
  const of = (list: ReviewAsk[]) => <ReviewAsks day="2026-12-29" asks={list} onAnswered={onAnswered} />;
  const view = render(of(asks));
  return { onAnswered, again: (list: ReviewAsk[]) => view.rerender(of(list)) };
}
const item = (text: string) => screen.getByText(text, { exact: false }).closest("li")!;
const press = (text: string, name: string) => fireEvent.click(within(item(text)).getByRole("button", { name }));
afterEach(() => { cleanup(); mocks.answerReviewAsk.mockReset(); });

// docs/superpowers/specs/2026-12-30-review-todos-design.md, Task 3
describe("the todos a review asks about", () => {
  it("are said with a button, each a line then; an ended one can come back", async () => {
    const heard = vi.fn();
    const off = onTodosChanged(heard);
    const [a, b] = [todo("a", "畫一張圖", { day: "2026-12-28" }), todo("b", "關掉通知")];
    const done = { ...a, state: "done" as const, version: 2 };
    mocks.answerReviewAsk.mockResolvedValueOnce(done).mockResolvedValueOnce(b).mockResolvedValueOnce({ ...a, version: 3 });
    const m = show([{ todo: a }, { todo: b }]);
    expect(item("畫一張圖").textContent).toContain("12/28 的回顧");
    press("畫一張圖", "做完了");
    await waitFor(() => expect(m.onAnswered).toHaveBeenCalledWith(done, true));
    expect(mocks.answerReviewAsk).toHaveBeenCalledWith("2026-12-29", { todo: "a", base: 1, state: "done" });
    expect(heard).toHaveBeenCalledTimes(1);
    off();
    m.again([{ todo: done, answered: true }, { todo: b }]);
    expect(document.activeElement).toBe(screen.getByText("做完了：畫一張圖"));

    press("關掉通知", "還要做");
    await waitFor(() => expect(m.onAnswered).toHaveBeenCalledWith(b, true));
    m.again([{ todo: done, answered: true }, { todo: b, answered: true }]);
    expect(within(item("還要做：關掉通知")).queryByRole("button")).toBeNull();

    press("做完了：畫一張圖", "復原");
    await waitFor(() => expect(mocks.answerReviewAsk).toHaveBeenLastCalledWith("2026-12-29", { todo: "a", base: 2, state: "open" }));
  });

  it("says what is there when it was changed elsewhere, and keeps the buttons when it could not be saved", async () => {
    const a = todo("a", "畫一張圖");
    const now = { ...a, state: "dropped" as const, version: 2 };
    mocks.answerReviewAsk.mockRejectedValueOnce(new ApiError(0, "network", null)).mockRejectedValueOnce(new ApiError(409, "conflict", { current: now }));
    const m = show([{ todo: a }]);
    press("畫一張圖", "做完了");
    expect((await screen.findByRole("alert")).textContent).toContain("沒有存成功");
    expect(m.onAnswered).not.toHaveBeenCalled();
    press("畫一張圖", "做完了");
    await waitFor(() => expect(m.onAnswered).toHaveBeenCalledWith(now, false));
    m.again([{ todo: now, answered: true }]);
    expect(document.activeElement).toBe(screen.getByText("不做了：畫一張圖"));
    // changed elsewhere later: the focus stays where the owner is
    (document.activeElement as HTMLElement).blur();
    m.again([{ todo: { ...now, state: "done", version: 3 }, answered: true }]);
    expect(document.activeElement).toBe(document.body);
    m.again([{ todo: now, answered: true }]);
    expect(screen.getByRole("alert").textContent).toContain("在別的地方改過了");
  });
});
