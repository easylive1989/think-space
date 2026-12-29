import type { Editor } from "@tiptap/core";

/** the owner takes over: from then on nothing scrolls by itself */
const HANDS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/**
 * Keeps an editor that opened at its article's end there while the article still grows (its pictures arrive after it is
 * drawn, and push the end off the screen), until the owner does anything.
 */
export function stayAtEnd(editor: Pick<Editor, "isDestroyed" | "isFocused" | "commands">, dom: Element): () => void {
  if (typeof ResizeObserver === "undefined") return () => {};
  const grown = new ResizeObserver(() => {
    // (not before the caret is put at the end: until then it is at the start)
    if (!editor.isDestroyed && editor.isFocused) editor.commands.scrollIntoView();
  });
  const stop = () => {
    grown.disconnect();
    for (const e of HANDS) window.removeEventListener(e, stop, true);
  };
  for (const e of HANDS) window.addEventListener(e, stop, { capture: true, passive: true });
  grown.observe(dom);
  return stop;
}
