import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReviewTodoOffer } from "@think/shared";

const mocks = vi.hoisted(() => ({
  answerReviewTodos: vi.fn(),
  lookup: vi.fn(async (ids: string[]) => ids.map((id) => ({ status: "ok", kind: "article", id, label: "慢慢讀", folderPath: "" }))),
}));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, ...mocks } };
});

import { ApiError } from "../src/api/client";
import { ReviewTodos, type TodoDrafts } from "../src/ask/ReviewTodos";
import { onTodosChanged } from "../src/reader/todos-changed";

const offer: ReviewTodoOffer = { id: "o", items: [{ text: "畫一張圖", sourceId: "a" }, { text: "關掉通知" }, { text: "找人聊" }] };
function show(o = offer, drafts: TodoDrafts = new Map()) {
  const on = { onAnswered: vi.fn(), onGone: vi.fn(), onLeave: vi.fn() };
  const view = render(<ReviewTodos day="2026-12-29" offer={o} drafts={drafts} {...on} />);
  return { ...on, again: (next: ReviewTodoOffer) => view.rerender(<ReviewTodos day="2026-12-29" offer={next} drafts={drafts} {...on} />) };
}
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const box = (n: number) => screen.getByRole("textbox", { name: `第 ${n} 件待辦` }) as HTMLInputElement;
afterEach(() => { cleanup(); mocks.answerReviewTodos.mockReset(); });

// docs/superpowers/specs/2026-12-30-review-todos-design.md, Task 2
describe("the todos a review offers", () => {
  it("adds the ones left checked, as reworded, and says so where the buttons were", async () => {
    mocks.answerReviewTodos.mockResolvedValue({ added: 2 });
    const heard = vi.fn();
    const off = onTodosChanged(heard);
    const m = show();
    await screen.findByText("慢慢讀");
    fireEvent.click(screen.getByRole("checkbox", { name: "加入：關掉通知" }));
    fireEvent.change(box(1), { target: { value: "畫兩張圖" } });
    fireEvent.click(button("加入 2 件"));
    await waitFor(() => expect(m.onAnswered).toHaveBeenCalledWith(2));
    expect(mocks.answerReviewTodos).toHaveBeenCalledWith("2026-12-29", { offer: "o", todos: [{ n: 0, text: "畫兩張圖" }, { n: 2, text: "找人聊" }] });
    expect(heard).toHaveBeenCalledTimes(1);
    off();
    m.again({ ...offer, added: 2 });
    const said = screen.getByText(/已加入 2 件待辦/);
    expect(document.activeElement).toBe(said);
    expect(screen.getByRole("link", { name: "打開待辦" }).getAttribute("href")).toBe("/inbox/todos");
  });

  it("adds none with 都不用, and cannot add nothing or an empty one", async () => {
    mocks.answerReviewTodos.mockResolvedValue({ added: 0 });
    const m = show();
    fireEvent.change(box(1), { target: { value: " " } });
    expect(button("加入 3 件").disabled).toBe(true);
    for (const c of screen.getAllByRole("checkbox")) fireEvent.click(c);
    expect(button("加入").disabled).toBe(true);
    fireEvent.click(button("都不用"));
    await waitFor(() => expect(m.onAnswered).toHaveBeenCalledWith(0));
    expect(mocks.answerReviewTodos).toHaveBeenCalledWith("2026-12-29", { offer: "o", todos: [] });
  });

  it("keeps what was changed when it could not be saved, and asks again for one answered elsewhere", async () => {
    mocks.answerReviewTodos.mockRejectedValueOnce(new ApiError(0, "network", null)).mockRejectedValueOnce(new ApiError(409, "offer_gone", null));
    const heard = vi.fn();
    const off = onTodosChanged(heard);
    const m = show();
    fireEvent.change(box(2), { target: { value: "關掉手機通知" } });
    fireEvent.click(button("加入 3 件"));
    await screen.findByRole("alert");
    expect(box(2).value).toBe("關掉手機通知");
    fireEvent.click(button("加入 3 件"));
    await waitFor(() => expect(m.onGone).toHaveBeenCalled());
    expect(m.onAnswered).not.toHaveBeenCalled();
    // it may be this answer, its reply lost: the list is read again, and the focus goes to what came of it
    expect(heard).toHaveBeenCalledTimes(1);
    off();
    m.again({ ...offer, added: 3 });
    expect(document.activeElement).toBe(screen.getByText(/已加入 3 件待辦/));
  });

  it("keeps what was changed as more are offered after it", () => {
    const drafts: TodoDrafts = new Map();
    show(offer, drafts);
    fireEvent.change(box(1), { target: { value: "畫兩張圖" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "加入：關掉通知" }));
    cleanup();
    show({ id: "o2", items: [...offer.items, { text: "另一件" }] }, drafts);
    expect(box(1).value).toBe("畫兩張圖");
    expect((screen.getByRole("checkbox", { name: "加入：關掉通知" }) as HTMLInputElement).checked).toBe(false);
    expect(button("加入 3 件").disabled).toBe(false);
  });
});
