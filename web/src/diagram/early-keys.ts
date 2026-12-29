import type { KeyboardEvent } from "react";

/**
 * An edit started before the editor's code had come, with a key pressed meanwhile typed at its end: what the editor starts
 * from, so nothing typed is lost. A key that types nothing leaves the edit as it is.
 */
export function typeAhead<E extends { text?: string; start: { text: string } }>(edit: E, e: KeyboardEvent): E {
  if (e.key.length !== 1 || e.altKey || e.metaKey || e.ctrlKey) return edit;
  e.preventDefault();
  return { ...edit, text: (edit.text ?? edit.start.text) + e.key };
}
