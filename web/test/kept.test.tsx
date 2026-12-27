import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { forgetKept, keptOf, useKeep, useKept } from "../src/ui/kept";

afterEach(cleanup);

describe("useKept", () => {
  it("shows what the page last had when it is opened again", () => {
    const first = renderHook(() => useKept<string[] | null>("list", null));
    expect(first.result.current[0]).toBeNull();
    act(() => first.result.current[1](["a"]));
    act(() => first.result.current[1]((l) => [...l!, "b"]));
    first.unmount();
    expect(renderHook(() => useKept<string[] | null>("list", null)).result.current[0]).toEqual(["a", "b"]);
    expect(renderHook(() => useKept<string[] | null>("another", null)).result.current[0]).toBeNull();
  });

  it("has nothing once it is forgotten, and a page still drawn does not put it back", () => {
    const page = renderHook(() => useKept<string[] | null>("list", null));
    act(() => page.result.current[1](["a"]));
    const by = renderHook(() => useKeep());
    by.result.current("other", 1);
    expect(keptOf("other")).toBe(1);
    forgetKept();
    page.rerender();
    // nor what it changes or reads after that; a page opened later keeps again
    act(() => page.result.current[1](["b"]));
    by.result.current("other", 2);
    page.unmount();
    expect([keptOf("list"), keptOf("other")]).toEqual([undefined, undefined]);
    renderHook(() => useKeep()).result.current("other", 3);
    expect(keptOf("other")).toBe(3);
  });
});
