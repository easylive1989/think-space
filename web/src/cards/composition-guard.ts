import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";

/**
 * Keeps a word being picked in an input method (注音, 拼音) open when a key in it deletes. ProseMirror reads text
 * that got shorter as a Backspace and runs the Backspace shortcuts (undoInputRule, list items, joinBackward…) before
 * it takes the change; TipTap dispatches what they make even when they do nothing, and that writes the selection back
 * to the page mid-composition, which ends it (macOS, Safari and Chrome). A key never reaches the shortcuts itself
 * while composing (ProseMirror stops it), so any handleKeyDown then is that guess: what it dispatches is dropped,
 * and only ProseMirror's own reading of the composition (meta `composition`) goes through.
 */
export const CompositionGuard = Extension.create({
  name: "compositionGuard",
  // before every keymap, so the guess is seen first
  priority: 10_000,
  addProseMirrorPlugins() {
    let guessing = false;
    return [new Plugin({
      props: {
        handleKeyDown(view) {
          if (!view.composing) return false;
          guessing = true;
          queueMicrotask(() => { guessing = false; });
          return false;
        },
      },
      filterTransaction: (tr) => !guessing || tr.getMeta("composition") !== undefined,
    })];
  },
});
