import { describe, it, expect } from "vitest";
import { askAnswered, closeAsk, openAsk, toggleAsk, awayFrom } from "../src/shell/ask-launch";
import { hereOf } from "../src/shell/AskLauncher";

describe("問 AI's launcher", () => {
  it("opens, closes and toggles, and asks for a question by its id", async () => {
    const { useAskLaunch } = await import("../src/shell/ask-launch");
    const { renderHook, act } = await import("@testing-library/react");
    const { result } = renderHook(() => useAskLaunch());
    act(() => closeAsk());
    expect(result.current.open).toBe(false);
    act(() => openAsk());
    expect(result.current).toMatchObject({ open: true, answered: false });
    act(() => toggleAsk());
    expect(result.current.open).toBe(false);
    act(() => openAsk("t1"));
    expect(result.current.want).toMatchObject({ threadId: "t1" });
    const seq = result.current.want!.seq;
    act(() => { closeAsk(); openAsk("t1"); });
    expect(result.current.want!.seq).toBe(seq + 1);
  });

  it("marks an answer that came while closed, until it is opened", async () => {
    const { useAskLaunch } = await import("../src/shell/ask-launch");
    const { renderHook, act } = await import("@testing-library/react");
    const { result } = renderHook(() => useAskLaunch());
    act(() => openAsk());
    act(() => askAnswered());
    expect(result.current.answered).toBe(false);
    act(() => { closeAsk(); askAnswered(); });
    expect(result.current.answered).toBe(true);
    act(() => openAsk());
    expect(result.current.answered).toBe(false);
  });

  it("offers what the page shows: an article, an inbox article, a board, a book (an article or a board its page may lend)", () => {
    expect(hereOf("/read/a1")).toEqual({ id: "a1", lends: true });
    expect(hereOf("/s/s%201")).toEqual({ id: "s 1", lends: true });
    expect(hereOf("/books/b1")).toEqual({ id: "b1" });
    expect(hereOf("/inbox/read/a1")).toEqual({ id: "a1", inbox: true });
    expect(hereOf("/inbox")).toBeNull();
    expect(hereOf("/books/listed/x")).toBeNull();
    expect(hereOf("/read")).toBeNull();
    expect(hereOf("/spaces")).toBeNull();
  });
});

describe("awayFrom", () => {
  const box = (left: number, right: number, top: number, bottom: number) => ({ left, right, bottom, width: right - left, height: bottom - top });
  it("stays in its corner without a panel at the bottom right", () => {
    expect(awayFrom([], 1440, 900)).toBe(0);
    expect(awayFrom([box(900, 1440, 0, 0)], 1440, 900)).toBe(0); // not shown
    expect(awayFrom([box(900, 1440, 0, 400)], 1440, 900)).toBe(0); // ends high up
    expect(awayFrom([box(200, 600, 0, 900)], 1440, 900)).toBe(0); // at the left
  });
  it("moves left of the leftmost panel docked at the right", () => {
    expect(awayFrom([box(920, 1440, 0, 900)], 1440, 900)).toBe(520);
    expect(awayFrom([box(920, 1432, 8, 892), box(1100, 1432, 8, 892)], 1440, 900)).toBe(520);
  });
  it("hides behind a drawer as wide as the screen", () => {
    expect(awayFrom([box(0, 375, 300, 812)], 375, 812)).toBe("hidden");
  });
});
