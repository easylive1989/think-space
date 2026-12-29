import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { Router } from "wouter";
import { BACK, backTo, Places } from "../src/shell/places";
import { followHistory, go, useSiteLocation } from "../src/shell/site-location";
import { forgetKept } from "../src/ui/kept";

/** the page as something that scrolls: as tall as it says */
const page = { scrollTop: 0, scrollHeight: 5000, clientHeight: 800, getAttribute: () => null, scrollTo(_: number, y: number) { this.scrollTop = Math.min(y, this.scrollHeight - this.clientHeight); } };
let frames: FrameRequestCallback[] = [];
const frame = () => act(() => { const now = frames; frames = []; for (const f of now) f(performance.now()); });
let stop = () => {};

const open = () => {
  stop = followHistory();
  render(<Router hook={useSiteLocation}><Places /></Router>);
};
const back = () => act(async () => {
  const popped = new Promise((r) => window.addEventListener("popstate", r, { once: true }));
  history.back();
  await popped;
});

beforeEach(() => {
  Object.defineProperty(document, "scrollingElement", { value: page, configurable: true });
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
  sessionStorage.clear();
  history.pushState(null, "", "/inbox");
  Object.assign(page, { scrollTop: 0, scrollHeight: 5000 });
});
afterEach(() => { cleanup(); stop(); vi.unstubAllGlobals(); });

describe("where a page was left (shell/places.ts)", () => {
  it("another page starts at the top; back is where it was, and so is a link that leads back", async () => {
    open();
    page.scrollTop = 1200;
    act(() => go("/inbox/read/a1"));
    expect(page.scrollTop).toBe(0);
    page.scrollTop = 300;
    await back();
    expect([location.pathname, page.scrollTop]).toEqual(["/inbox", 1200]);
    act(() => go("/inbox/read/a1"));
    act(() => go("/inbox", { state: { ...BACK } }));
    expect(page.scrollTop).toBe(1200);
    // the ribbon's 收件匣 on an article of it is a way back too
    act(() => go("/inbox/read/a1"));
    act(() => go("/inbox"));
    expect(page.scrollTop).toBe(1200);
    // from another area: from the top
    act(() => go("/books"));
    act(() => go("/inbox"));
    expect(page.scrollTop).toBe(0);
  });

  it("waits for as much of the page as there was, and gives way to the reader's hand", async () => {
    open();
    page.scrollTop = 1200;
    act(() => go("/books"));
    page.scrollHeight = 900;
    await back();
    expect(page.scrollTop).toBe(0);
    frame();
    expect(page.scrollTop).toBe(0);
    page.scrollHeight = 5000;
    frame();
    expect(page.scrollTop).toBe(1200);

    act(() => go("/books"));
    page.scrollHeight = 900;
    await back();
    window.dispatchEvent(new Event("wheel"));
    page.scrollHeight = 5000;
    frame();
    expect(page.scrollTop).toBe(0);
  });

  it("left again before it was put back, it is still where it was to be", async () => {
    open();
    page.scrollTop = 1200;
    act(() => go("/books"));
    page.scrollHeight = 900;
    await back();
    act(() => go("/cards"));
    page.scrollHeight = 5000;
    await back();
    expect(page.scrollTop).toBe(1200);
  });

  describe("the side column", () => {
    /** a column of the page, as tall as it says; `height` 0 is one hidden */
    const column = (height = 800) => {
      const el = document.createElement("nav");
      el.className = "area-side";
      Object.defineProperties(el, { scrollHeight: { value: 3000 }, clientHeight: { value: height } });
      document.body.append(el);
      return el;
    };
    afterEach(() => { for (const el of document.querySelectorAll("body > .area-side")) el.remove(); });

    it("stays where it is from one page beside it to the next, there and back", async () => {
      open();
      const side = column();
      side.scrollTop = 900;
      page.scrollTop = 1200;
      act(() => go("/inbox/f1"));
      expect([page.scrollTop, side.scrollTop]).toEqual([0, 900]);
      side.scrollTop = 1500;
      act(() => go("/inbox/read/a1"));
      expect(side.scrollTop).toBe(1500);
      act(() => go("/inbox/f1", { state: { ...BACK } }));
      expect(side.scrollTop).toBe(1500);
      await back();
      await back();
      await back();
      expect([location.pathname, page.scrollTop, side.scrollTop]).toEqual(["/inbox", 1200, 1500]);
    });

    it("drawn anew beside the next page, is put where it was", () => {
      open();
      const side = column();
      side.scrollTop = 900;
      act(() => { go("/inbox/f1"); side.remove(); column(); });
      expect(document.querySelector(".area-side")!.scrollTop).toBe(900);
    });

    it("of another area starts at its top, and is where it was on the way back", async () => {
      open();
      const side = column();
      side.scrollTop = 900;
      act(() => { go("/spaces"); side.remove(); column(); });
      const other = document.querySelector(".area-side")!;
      expect(other.scrollTop).toBe(0);
      other.scrollTop = 300;
      await back();
      expect(other.scrollTop).toBe(900);
    });
  });

  it("an address changed in place moves nothing, and keeps the entry's name and state", () => {
    open();
    const name = history.state.place;
    page.scrollTop = 700;
    act(() => go("/inbox?show=all", { replace: true, state: { inboxList: "/inbox" } }));
    expect([page.scrollTop, history.state]).toEqual([700, { inboxList: "/inbox", place: name }]);
  });

  it("a reload is where it was", () => {
    open();
    page.scrollTop = 640;
    window.dispatchEvent(new Event("pagehide"));
    cleanup();
    stop();
    page.scrollTop = 0;
    open();
    expect(page.scrollTop).toBe(640);
  });

  it("the link back to the shelf has its category, until all is forgotten", () => {
    open();
    act(() => go("/books?category=x"));
    act(() => go("/books/b1"));
    expect(backTo("/books")).toBe("/books?category=x");
    forgetKept();
    expect(backTo("/books")).toBe("/books");
  });
});
