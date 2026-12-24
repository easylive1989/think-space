import { describe, it, expect } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAskPlace, useAskPlaceLendsNone, useAskPlaceNone, useAskPlaceShown, type AskPlace } from "../src/shell/ask-launch";

const placeOf = (id: string) => ({ scope: "article", id, agent: {}, review: () => {} }) as unknown as AskPlace;

// the article or board a page lends to 問 AI's dialog (docs/superpowers/specs/2026-12-16-one-ai-entry-design.md)
describe("the place a page lends to 問 AI", () => {
  it("is the page's while it is shown, and goes with it", () => {
    const shown = renderHook(() => useAskPlaceShown());
    const page = renderHook(({ p }) => useAskPlace(p), { initialProps: { p: placeOf("a1") as AskPlace | null } });
    expect(shown.result.current?.id).toBe("a1");
    act(() => page.rerender({ p: null }));
    expect(shown.result.current).toBeNull();
    act(() => page.rerender({ p: placeOf("a1") }));
    act(() => page.unmount());
    expect(shown.result.current).toBeNull();
  });

  it("is not taken back by another page that lends nothing (a board in the panel beside an article)", () => {
    const shown = renderHook(() => useAskPlaceShown());
    const article = renderHook(() => useAskPlace(placeOf("a1")));
    const panel = renderHook(() => useAskPlace(null));
    act(() => panel.rerender());
    expect(shown.result.current?.id).toBe("a1");
    act(() => { panel.unmount(); article.unmount(); });
  });

  it("says which page lends nothing, until that page goes", () => {
    const none = renderHook(() => useAskPlaceLendsNone());
    const page = renderHook(({ id }) => useAskPlaceNone(id), { initialProps: { id: null as string | null } });
    expect(none.result.current).toBeNull();
    act(() => page.rerender({ id: "h1" }));
    expect(none.result.current).toBe("h1");
    act(() => page.unmount());
    expect(none.result.current).toBeNull();
  });
});
