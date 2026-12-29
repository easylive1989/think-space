import { useEffect, useRef, useSyncExternalStore } from "react";
import type { PlainKey } from "../i18n";
import { isImeKey } from "../ui/ime";

/**
 * 全站快捷鍵 (2026-12-05, docs/superpowers/specs/2026-12-05-keyboard-shortcuts-design.md): one key does something on
 * this page, g and a second key goes somewhere, ? lists them. What a press is, where it is typing, which pages keep their
 * keys to themselves: plain functions here; shell/ShortcutListener listens.
 */

type KeyPress = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing" | "keyCode" | "repeat">;

/** the keys a code names when the layout types no Latin letters (注音: ㄕ where g is) */
const CODE_KEYS: Record<string, [string, string?]> = {
  Slash: ["/", "?"], BracketLeft: ["["], BracketRight: ["]"], Comma: [","], Period: ["."], Backslash: ["\\"],
};

/**
 * The shortcut a press is: the letter or sign typed (lower case), else the key at that place on a US keyboard; null
 * for anything held with ⌘, Ctrl or Alt, Shift with a letter, a key held down, and a press an input method is composing
 * (isComposing, or keyCode 229: Safari's confirming key comes after compositionend).
 */
export function keyOf(e: KeyPress): string | null {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || isImeKey(e)) return null;
  const typed = e.key.length === 1 && e.key >= "!" && e.key <= "~" ? e.key : null;
  let k = typed;
  if (k === null && (e.key.length === 1 || e.key === "Unidentified")) {
    const letter = /^Key([A-Z])$/.exec(e.code);
    if (letter) k = e.shiftKey ? letter[1]! : letter[1]!.toLowerCase();
    else if (/^Digit[0-9]$/.test(e.code) && !e.shiftKey) k = e.code.slice(5);
    else if (CODE_KEYS[e.code]) k = (e.shiftKey ? CODE_KEYS[e.code]![1] : CODE_KEYS[e.code]![0]) ?? null;
  }
  if (k === null) return null;
  // Shift with a letter is somebody else's (an editor's, Excalidraw's); Shift with / is ?
  if (/^[A-Z]$/.test(k)) return null;
  return k;
}

/** what types, or keeps its keys to itself: there, a key is never a shortcut */
const TYPING = [
  "input", "textarea", "select", "[contenteditable]:not([contenteditable='false'])",
  "[role='application']", "[role='menu']", "[role='listbox']", "[role='combobox']", "[role='textbox']",
  // an open dialog (search, 問 AI, a confirmation, the list of keys), and a board beside what is read
  "dialog", ".space-panel-wrap",
].join(",");

/** whether a press at `target` is typing (or for something with keys of its own) */
export function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLInputElement && (target.type === "checkbox" || target.type === "radio")) return false;
  return target.closest(TYPING) !== null || (target instanceof HTMLElement && target.isContentEditable === true);
}

/**
 * Pages whose single keys are another's: a board (Excalidraw's tools; the four diagrams type into a node), an open
 * book (its pages turn by keys, an EPUB's page is a frame), a board drawn inside an article.
 */
export function singleKeysOn(path: string): boolean {
  if (path.startsWith("/s/") || path.startsWith("/embed/")) return false;
  if (path.startsWith("/books/") && !path.startsWith("/books/listed/")) return false;
  return true;
}

/** how long g waits for where to go */
export const G_WAIT_MS = 1500;

export type Step = { kind: "start" } | { kind: "goto"; key: string } | { kind: "key"; key: string };
/** a press after g (`gAt`: when g was pressed, null when it was not) goes somewhere; g alone starts waiting */
export function nextStep(gAt: number | null, key: string, now: number): Step {
  if (gAt !== null && now - gAt <= G_WAIT_MS) return { kind: "goto", key };
  if (key === "g") return { kind: "start" };
  return { kind: "key", key };
}

export interface GotoTarget { key: string; href: string; label: PlainKey }
const GOTO: (GotoTarget & { trial?: false })[] = [
  { key: "i", href: "/inbox", label: "nav.inbox" },
  { key: "d", href: "/read", label: "nav.docs" },
  { key: "b", href: "/books", label: "nav.books" },
  { key: "w", href: "/spaces", label: "nav.spaces" },
  { key: "c", href: "/cards", label: "nav.cards" },
  { key: "p", href: "/proposals", label: "nav.proposals", trial: false },
  { key: "s", href: "/settings", label: "nav.settings" },
];
/** where g goes (the trial has no 提議) */
export const gotoTargets = (trial: boolean): GotoTarget[] =>
  GOTO.filter((g) => !(trial && g.trial === false)).map(({ key, href, label }) => ({ key, href, label }));

const SINGLE_KEYS = "think.singleKeys";
/** single-key shortcuts are on unless turned off on this device (設定 › 閱讀; WCAG 2.1.4) */
export function readSingleKeys(storage: Storage | null): boolean {
  try { return storage?.getItem(SINGLE_KEYS) !== "off"; } catch { return true; }
}
export function saveSingleKeys(storage: Storage | null, on: boolean) {
  try {
    if (on) storage?.removeItem(SINGLE_KEYS);
    else storage?.setItem(SINGLE_KEYS, "off");
  } catch { /* only a convenience */ }
}

/** one of a page's keys: `when` false while the page does not offer it (a button not there) */
export interface PageKey { key: string; label: PlainKey; run(): void; when?: boolean }
interface PageEntry { group: PlainKey; keys: PageKey[] }

// the pages' keys, the page opened last on top
const stack: { current: PageEntry }[] = [];
const listeners = new Set<() => void>();
let version = 0;
const tell = () => { version++; for (const l of listeners) l(); };

/**
 * the open page's keys (only those it offers now), or null: the page opened last that offers any (an article read in
 * the inbox is drawn inside the inbox's page, whose own keys are off meanwhile)
 */
export function pageKeys(): PageEntry | null {
  for (let i = stack.length - 1; i >= 0; i--) {
    const e = stack[i]!.current;
    const keys = e.keys.filter((k) => k.when !== false);
    if (keys.length > 0 || i === 0) return { group: e.group, keys };
  }
  return null;
}
/** re-renders when a page's keys change (the list of keys reads them) */
export const usePageKeysVersion = () =>
  useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => version);

/**
 * While mounted, the page's keys, under `group` in the list of keys. The functions may change every render; which
 * keys there are (and their `when`) is told to the list.
 */
export function useShortcuts(group: PlainKey, keys: PageKey[]) {
  const entry = useRef<{ current: PageEntry } | null>(null);
  if (entry.current === null) entry.current = { current: { group, keys } };
  entry.current.current = { group, keys };
  const shape = keys.map((k) => `${k.key}${k.when === false ? "-" : "+"}`).join(" ");
  useEffect(() => {
    const e = entry.current!;
    stack.push(e);
    tell();
    return () => {
      const at = stack.indexOf(e);
      if (at >= 0) stack.splice(at, 1);
      tell();
    };
  }, []);
  useEffect(() => { tell(); }, [shape, group]);
}
