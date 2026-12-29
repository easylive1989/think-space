import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stayAtEnd } from "../src/reader/stay-at-end";

let grow = () => {};
let watching = false;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class {
    constructor(told: () => void) { grow = () => { if (watching) told(); }; }
    observe() { watching = true; }
    disconnect() { watching = false; }
  });
});
afterEach(() => vi.unstubAllGlobals());

const opened = (isFocused = true) => {
  const scrollIntoView = vi.fn();
  const editor = { isDestroyed: false, isFocused, commands: { scrollIntoView } } as unknown as Parameters<typeof stayAtEnd>[0];
  return { editor, scrollIntoView };
};

test("an article that grows after it opened is scrolled to its end again", () => {
  const { editor, scrollIntoView } = opened();
  const stop = stayAtEnd(editor, document.body);
  grow();
  grow();
  expect(scrollIntoView).toHaveBeenCalledTimes(2);
  stop();
  grow();
  expect(scrollIntoView).toHaveBeenCalledTimes(2);
});

test("not before the caret is at the end", () => {
  const { editor, scrollIntoView } = opened(false);
  const stop = stayAtEnd(editor, document.body);
  grow();
  expect(scrollIntoView).not.toHaveBeenCalled();
  stop();
});

test.each(["wheel", "touchstart", "pointerdown", "keydown"])("%s: the owner took over, nothing scrolls by itself", (hand) => {
  const { editor, scrollIntoView } = opened();
  stayAtEnd(editor, document.body);
  window.dispatchEvent(new Event(hand));
  grow();
  expect(scrollIntoView).not.toHaveBeenCalled();
});
