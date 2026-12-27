import { afterEach, describe, expect, it, vi } from "vitest";
import { change, motionOf } from "../src/shell/transition";

describe("which motion a page comes with", () => {
  it.each([
    ["/inbox", "/books", "area"], ["/spaces", "/settings", "area"], ["/inbox", "/inbox/f1", "area"], ["/read/a", "/s/b", "area"], ["/s/a", "/s/b", "area"],
    ["/spaces", "/s/a", "into"], ["/books", "/books/b", "into"], ["/books", "/books/listed/b", "into"], ["/inbox/f1", "/inbox/read/a", "into"], ["/inbox/saved/x", "/inbox/read/a", "into"],
    ["/s/a", "/spaces", "back"], ["/books/b", "/books", "back"], ["/inbox/read/a", "/inbox/f1", "back"],
    ["/read", "/read/a", "none"], ["/read/a", "/read/b", "none"], ["/cards", "/cards", "none"],
    ["/settings", "/settings/ai", "area"], ["/s/a", "/books", "area"], ["/inbox/read/a", "/inbox/read/b", "area"],
  ])("%s to %s: %s", (from, to, motion) => { expect(motionOf(from, to)).toBe(motion); });

  it("a phone's 設定 is a list, its parts one deeper", () => {
    expect([motionOf("/settings", "/settings/ai", true), motionOf("/settings/ai", "/settings", true), motionOf("/settings/ai", "/settings/trash", true)]).toEqual(["into", "back", "area"]);
  });
});

describe("drawing it", () => {
  afterEach(() => { vi.unstubAllGlobals(); delete (document as any).startViewTransition; });
  const reduced = (on: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: on && q.includes("reduce") }));

  it("at once where the browser cannot, or the owner asked for less motion", () => {
    const drawn = vi.fn();
    reduced(false);
    change("area", drawn);
    expect(drawn).toHaveBeenCalledTimes(1);
    (document as any).startViewTransition = vi.fn();
    reduced(true);
    change("area", drawn);
    expect(drawn).toHaveBeenCalledTimes(2);
    expect((document as any).startViewTransition).not.toHaveBeenCalled();
  });

  it("says which motion while it lasts, the last one's to the end", async () => {
    reduced(false);
    const ends: (() => void)[] = [];
    (document as any).startViewTransition = (update: () => void) => { update(); return { ready: Promise.resolve(), finished: new Promise<void>((r) => ends.push(r)), skipTransition() {} }; };
    change("area", () => {});
    change("back", () => {});
    ends[0]!();
    await new Promise((r) => setTimeout(r));
    expect(document.documentElement.dataset.motion).toBe("back");
    ends[1]!();
    await new Promise((r) => setTimeout(r));
    expect(document.documentElement.dataset.motion).toBeUndefined();
  });
});
