import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BookPage } from "../src/books/BookPage";

const mocks = vi.hoisted(() => ({ edit: vi.fn() }));
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: true, loading: false }) }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<any>();
  const none = async () => [];
  return { ...mod, api: { ...mod.api, getBook: async () => book, listEbooks: none, listBookCategories: none, listArticles: none, editBook: mocks.edit } };
});
const book = { id: "b1", title: "原名", author: "作者", percent: 0, version: 1, createdAt: 1, updatedAt: 1 };

beforeEach(() => { mocks.edit.mockReset().mockImplementation(async (_id: string, base: number, edit: object) => ({ ...book, ...edit, version: base + 1 })); });
afterEach(cleanup);
const open = async () => {
  const view = render(<BookPage params={{ id: "b1" }} />);
  return { view, title: await screen.findByDisplayValue("原名") as HTMLInputElement };
};

describe("a book's page", () => {
  it("saves a field still typed in when the page is left without leaving the field", async () => {
    const { view, title } = await open();
    fireEvent.change(title, { target: { value: "新名" } });
    view.unmount();
    await act(async () => {});
    expect(mocks.edit.mock.calls).toEqual([["b1", 1, { title: "新名" }, { keepalive: true }]]);
  });

  it("saves it and asks when the tab is closed, and sends nothing for a page only looked at", async () => {
    const { title } = await open();
    const close = () => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
    expect(close()).toBe(false);
    fireEvent.change(title, { target: { value: "新名" } });
    expect(close()).toBe(true);
    await act(async () => {});
    expect(close()).toBe(false);
    expect(mocks.edit).toHaveBeenCalledTimes(1);
  });

  it("does not take the Enter that picks a word in an input method for the end of typing", async () => {
    const { title } = await open();
    title.focus();
    fireEvent.change(title, { target: { value: "ㄒㄧㄣ" } });
    fireEvent.keyDown(title, { key: "Enter", isComposing: true, keyCode: 229 });
    await act(async () => {});
    expect([mocks.edit.mock.calls.length, document.activeElement === title]).toEqual([0, true]);
    fireEvent.keyDown(title, { key: "Enter", keyCode: 13 });
    await act(async () => {});
    expect(mocks.edit).toHaveBeenCalledTimes(1);
  });
});
