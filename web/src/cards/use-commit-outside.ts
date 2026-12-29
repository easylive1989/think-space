import { useEffect, useRef, type RefObject } from "react";
import { editingCard } from "./card-store";

/** Commits once: on a pointer down outside `ref`, or when `commit` is called directly (e.g. Escape). */
export function useCommitOutside<T = string>(
  ref: RefObject<HTMLElement | null>,
  read: () => T,
  onCommit: (value: T) => void,
  onSync?: (value: T) => void,
) {
  const done = useRef(false);
  const latest = useRef({ read, onCommit, onSync });
  latest.current = { read, onCommit, onSync };

  const commit = () => {
    if (done.current) return;
    done.current = true;
    latest.current.onCommit(latest.current.read());
  };

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element;
      // the mention menu and the color bar live in document.body but belong to the editor
      if (target.closest?.(".mention-menu, .text-color-bar")) return;
      if (ref.current && !ref.current.contains(target)) commit();
    };
    window.addEventListener("pointerdown", onDown, true);
    const unregister = editingCard.registerEditor({
      commit,
      sync: () => { if (!done.current) latest.current.onSync?.(latest.current.read()); },
    });
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      unregister();
    };
  }, []);

  return commit;
}

/** keeps Excalidraw shortcuts (Delete removes the element, letters switch tools) away from editors */
export const keyboardIsolation = {
  onKeyDown: (e: { stopPropagation(): void }) => e.stopPropagation(),
  onKeyUp: (e: { stopPropagation(): void }) => e.stopPropagation(),
};

/**
 * Escape closes the editor, unless it was closing the mention menu. ProseMirror marks every Escape as
 * handled (defaultPrevented), so whether the menu was open is read before the editor sees the key.
 */
export function escapeCommits(commit: () => void) {
  let menuOpen = false;
  return {
    onKeyDownCapture: () => { menuOpen = !!document.querySelector(".mention-menu"); },
    onKeyDown: (e: { key: string; stopPropagation(): void }) => {
      e.stopPropagation();
      if (e.key === "Escape" && !menuOpen) commit();
    },
  };
}

/**
 * Reads the editor's text, or the text it opened with while nothing was edited: the editor writes some text back
 * in its own way (`{{red|a}}{{red|b}}` as `{{red|ab}}`, say), and opening a card must never store a change.
 */
export function useUnchangedAsIs<E>(initial: string, editor: E | null, serialize: (editor: E) => string): () => string {
  const opened = useRef<string | undefined>(undefined);
  // the first: what was typed so far comes back as `initial` once it is synced
  const { current: first } = useRef(initial);
  // as the editor wrote the text before any edit
  if (editor && opened.current === undefined) opened.current = serialize(editor);
  return () => {
    if (!editor) return first;
    const now = serialize(editor);
    return now === opened.current ? first : now;
  };
}
