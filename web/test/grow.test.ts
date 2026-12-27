import { afterEach, describe, expect, it, vi } from "vitest";
import { cardOf, growing, openingOf } from "../src/shell/grow";

const at = (el: Element, top: number, left: number, width: number, height: number) =>
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({ top, left, width, height, right: left + width, bottom: top + height } as DOMRect);
const nameOf = (sel: string) => (document.querySelector<HTMLElement>(sel)!.style as { viewTransitionName?: string }).viewTransitionName ?? "";

afterEach(() => { document.body.innerHTML = ""; delete document.documentElement.dataset.grow; });

describe("a card that becomes its page", () => {
  it("is the one of that page that can be seen", () => {
    document.body.innerHTML = `<i data-grows="/s/a" id="far"></i><i data-grows="/s/b"></i><i data-grows="/s/a" id="near"></i>`;
    at(document.querySelector("#far")!, -500, 0, 200, 100);
    at(document.querySelector("#near")!, 100, 50, 200, 100);
    expect(cardOf("/s/a")?.id).toBe("near");
    expect(cardOf("/s/b")).toBeNull(); // of no size here
    expect(cardOf("/s/none")).toBeNull();
  });

  it("opens from the card's edges, kept inside the window", () => {
    document.body.innerHTML = `<i></i>`;
    const el = document.querySelector("i")!;
    at(el, -20, 50, 200, 100);
    expect(openingOf(el)).toBe(`0px ${innerWidth - 250}px ${innerHeight - 80}px 50px`);
  });

  it("gives its title's name on to the page's title, and leaves nothing behind", () => {
    document.body.innerHTML = `<div data-grows="/s/a"><b data-grows-part></b></div><h1 data-grown></h1>`;
    at(document.querySelector("div")!, 100, 50, 200, 100);
    at(document.querySelector("h1")!, 10, 10, 200, 40);
    const g = growing("/spaces", "/s/a", false);
    g.before();
    expect([nameOf("b"), document.documentElement.dataset.grow]).toEqual(["grown-part", "into"]);
    g.after();
    expect([nameOf("b"), nameOf("h1")]).toEqual(["", "grown-part"]);
    g.over();
    expect([nameOf("b"), nameOf("h1"), document.documentElement.dataset.grow]).toEqual(["", "", undefined]);
  });

  it("does not grow without a card in sight", () => {
    document.body.innerHTML = `<h1 data-grown></h1>`;
    at(document.querySelector("h1")!, 10, 10, 200, 40);
    const g = growing("/spaces", "/s/a", false);
    g.before(); g.after();
    expect([nameOf("h1"), document.documentElement.dataset.grow]).toEqual(["", undefined]);
  });
});
