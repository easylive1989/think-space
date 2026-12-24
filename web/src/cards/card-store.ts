import { useSyncExternalStore } from "react";

let current: string | null = null;
const listeners = new Set<() => void>();
let active: { commit: () => void; sync: () => void } | null = null;

/**
 * Which card is being edited. Cards subscribe to this instead of receiving it as a prop, so the
 * renderEmbeddable callback never changes and Excalidraw does not re-render every card (P1).
 */
export const editingCard = {
  get: () => current,
  set(id: string | null) {
    if (id === current) return;
    current = id;
    for (const l of listeners) l();
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  },
  /** the open editor registers how to commit itself, so leaving the page cannot drop typed text */
  registerEditor(editor: { commit: () => void; sync: () => void }) {
    active = editor;
    return () => { if (active === editor) active = null; };
  },
  /** writes the open editor's text and closes it */
  commitActive() {
    active?.commit();
  },
  /** writes the open editor's text but keeps it open, e.g. when the tab is hidden */
  syncActive() {
    active?.sync();
  },
};

export const useEditingCard = () => useSyncExternalStore(editingCard.subscribe, editingCard.get);
