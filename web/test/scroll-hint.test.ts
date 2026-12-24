import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { showScrollBarsWhileScrolling } from "../src/ui/scroll-hint";

describe("showScrollBarsWhileScrolling", () => {
  let stop: () => void;
  beforeEach(() => { vi.useFakeTimers(); document.body.innerHTML = `<main class="reader-main"></main><div class="other"></div>`; });
  afterEach(() => { stop?.(); vi.useRealTimers(); });
  const scroll = (el: Element) => el.dispatchEvent(new Event("scroll"));

  it("marks the article while it scrolls and a second after its last scroll takes the mark away", () => {
    stop = showScrollBarsWhileScrolling(document, ".reader-main");
    const article = document.querySelector(".reader-main")!;
    expect(article.hasAttribute("data-scrolling")).toBe(false);
    scroll(article);
    expect(article.hasAttribute("data-scrolling")).toBe(true);
    vi.advanceTimersByTime(800);
    scroll(article);
    vi.advanceTimersByTime(800);
    expect(article.hasAttribute("data-scrolling")).toBe(true);
    vi.advanceTimersByTime(250);
    expect(article.hasAttribute("data-scrolling")).toBe(false);
  });

  it("leaves what else scrolls alone, and stops when told", () => {
    stop = showScrollBarsWhileScrolling(document, ".reader-main");
    const other = document.querySelector(".other")!;
    scroll(other);
    expect(other.hasAttribute("data-scrolling")).toBe(false);
    stop();
    const article = document.querySelector(".reader-main")!;
    scroll(article);
    expect(article.hasAttribute("data-scrolling")).toBe(false);
  });
});
