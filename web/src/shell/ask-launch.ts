import { useEffect, useRef, useSyncExternalStore } from "react";
import type { AgentJob, AgentStart } from "@think/shared";
import type { Agent } from "../ai/use-agent";
import { showSiteOnly } from "../trial/site-only";

/**
 * 問 AI is a dialog over any page (2026-12-03, Paul's ask: a floating button, not a page of its own). Whatever opens
 * it (the button, ⌘/Ctrl+J, the search page, an old /ask address) says so here; AskLauncher draws the dialog.
 * Kept apart from ask/ so the shell does not download 問 AI before it is opened.
 */
export interface AskLaunch {
  open: boolean;
  /**
   * a conversation to show when it opens (an old /ask/<id> address, 看提議 on an article or board): seq tells one ask
   * from the next; scope and scopeId: the place it is on (none: 問 AI's own)
   */
  want: { threadId: string; seq: number; scope?: "article" | "space" | "review"; scopeId?: string; look?: boolean; todo?: TodoLaunch } | null;
  /** an answer came while the dialog was closed: the button says so until it is opened */
  answered: boolean;
  /** the words selected on the page when it was opened (2026-12-14, Paul's ask): quoted with the question; seq tells one opening from the next */
  quote: { text: string; seq: number } | null;
}

let state: AskLaunch = { open: false, want: null, answered: false, quote: null };
const listeners = new Set<() => void>();
const set = (next: Partial<AskLaunch>) => { state = { ...state, ...next }; for (const l of listeners) l(); };

/**
 * Opens the dialog. `selected`: the words selected on the page as it was pressed (a press may clear the selection
 * before the click); none: what is selected now. An old /ask address names a question and quotes nothing.
 */
export function openAsk(threadId?: string, selected?: string | null, on?: { scope: "article" | "space"; scopeId: string }) {
  // the trial has no AI: its button and ⌘J say 問 AI is the site's (2026-12-19)
  if (__TRIAL__) return showSiteOnly("ask");
  const want = threadId ? { threadId, seq: (state.want?.seq ?? 0) + 1, ...on } : null;
  if (state.open) { if (want) set({ want }); return; }
  const text = threadId ? null : selected !== undefined ? selected : pageSelection();
  set({
    open: true, answered: false,
    quote: text ? { text, seq: (state.quote?.seq ?? 0) + 1 } : null,
    ...(want ? { want } : {}),
  });
}
/**
 * 和 AI 一起回顧 (docs/superpowers/specs/2026-12-23-review-chat-design.md 2): opens the dialog on that day's review, its
 * conversation so far or, none yet, a new one the dialog begins (threadId ""). `look`: only to look at it (from a todo),
 * so none is begun by itself where it was deleted since: that is what 開始回顧 there is for
 */
export function openReview(day: string, look = false) {
  if (__TRIAL__) return;
  const want = { threadId: "", seq: (state.want?.seq ?? 0) + 1, scope: "review" as const, scopeId: day, ...(look ? { look } : {}) };
  set({ open: true, answered: false, quote: null, want });
}
/** 和 AI 一起做: the todo a new conversation is to work on, and what is named with it (what it was about, the notes on it) */
export interface TodoLaunch { id: string; text: string; named: { id: string; label: string }[] }
/**
 * 和 AI 一起做 (docs/superpowers/specs/2026-12-30-review-todos-design.md, Task 4): opens the dialog on a new
 * conversation with the first message written, not sent. Going on with one is openAsk(its conversation)
 */
export function openTodo(todo: TodoLaunch) {
  if (__TRIAL__) return showSiteOnly("ask");
  set({ open: true, answered: false, quote: null, want: { threadId: "", seq: (state.want?.seq ?? 0) + 1, todo } });
}
export const closeAsk = () => { if (state.open) set({ open: false }); };
export const toggleAsk = () => (state.open ? closeAsk() : openAsk());

/** pages whose words are not in the page's own selection (a book's chapters, each in its own iframe) say how to read theirs */
const selectionSources = new Set<() => string | null>();
export function selectionSource(read: () => string | null): () => void {
  selectionSources.add(read);
  return () => { selectionSources.delete(read); };
}

/** the words selected on the page now, as one quote (none: nothing, or only what is in the dialog or in a box being typed in) */
export function pageSelection(): string | null {
  for (const read of selectionSources) {
    const words = tidySelection(read() ?? "");
    if (words) return words;
  }
  const selection = typeof document === "undefined" ? null : document.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const at = selection.getRangeAt(0).commonAncestorContainer;
  const el = at instanceof Element ? at : at.parentElement;
  if (el?.closest("dialog.ask-dialog, textarea, input")) return null;
  return tidySelection(selection.toString()) || null;
}

/** a selection's words: no blank space around, at most one empty line between paragraphs */
export function tidySelection(words: string): string {
  return words.replace(/\r\n?/g, "\n").replace(/[ \t\u00a0]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
export const askAnswered = () => { if (!state.open) set({ answered: true }); };

export function useAskLaunch(): AskLaunch {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => state);
}

/**
 * Panels docked at the right of a page (the panel beside a reader, an AI panel, a reader's side column) say so with
 * this callback ref: the floating button keeps clear of them (its corner would cover their own buttons).
 */
const docks = new Set<HTMLElement>();
const dockListeners = new Set<() => void>();
const docksChanged = () => { for (const l of dockListeners) l(); };
export function rightDock(el: HTMLElement | null) {
  if (!el) return;
  docks.add(el);
  docksChanged();
  return () => { docks.delete(el); docksChanged(); };
}
export function watchDocks(listener: () => void): () => void {
  dockListeners.add(listener);
  return () => { dockListeners.delete(listener); };
}
export const dockedPanels = (): readonly HTMLElement[] => [...docks];

export type DockedAway = number | "hidden";
/**
 * How far left of its corner the button goes for the panels shown (their boxes), in a window this wide and tall:
 * 0 when none reaches the bottom right corner, "hidden" when one covers most of the width (a drawer from the bottom).
 */
export function awayFrom(boxes: readonly { left: number; right: number; bottom: number; width: number; height: number }[], width: number, height: number): DockedAway {
  let left = width;
  for (const b of boxes) {
    if (b.width < 1 || b.height < 1 || b.right < width - 48 || b.bottom < height - 160) continue;
    left = Math.min(left, b.left);
  }
  if (left >= width) return 0;
  if (left < width * 0.4) return "hidden";
  return Math.round(width - left);
}

/**
 * The article or board the page shows, when AI may propose changes to it (docs/superpowers/specs/
 * 2026-12-16-one-ai-entry-design.md 4): the page keeps its own conversation hook (it takes in what AI writes, locks
 * its editor, draws a proposal) and lends it to 問 AI's dialog, with what goes along with a message.
 */
export interface AskPlace {
  scope: "article" | "space";
  id: string;
  agent: Agent;
  /** what the owner selected, or where the cursor is, as a message leaves */
  context?: () => Pick<AgentStart, "selection" | "cursor" | "selected" | "view">;
  /** said under the box (a board's: 已選 3 個元素) */
  selectedNote?: string | null;
  /** made ready before a message leaves (an editor's draft saved): a reason not to send, or null */
  beforeSend?: () => Promise<string | null>;
  /** what a waiting proposal would change, drawn on the page itself (看差異) */
  review(): void;
  /** where a message's writes are on the page */
  show?(job: AgentJob): void;
}

let place: AskPlace | null = null;
/** the article or board whose page has said it lends nothing (an HTML article, one not found, a read-only board) */
let lendsNone: string | null = null;
const placeListeners = new Set<() => void>();
const placeChanged = () => { for (const l of placeListeners) l(); };
/**
 * The page lends its place to the dialog, as it is at each render; gone with the page. Null lends nothing, and takes
 * back only what this page lent (a board in the panel beside an article leaves the article's alone)
 */
export function useAskPlace(next: AskPlace | null) {
  const mine = useRef<AskPlace | null>(null);
  useEffect(() => {
    if (next) {
      mine.current = next;
      place = next;
      placeChanged();
    } else if (mine.current) {
      if (place === mine.current) { place = null; placeChanged(); }
      mine.current = null;
    }
  });
  useEffect(() => () => {
    if (place && place === mine.current) { place = null; placeChanged(); }
  }, []);
}
/**
 * The page of this article or board has made up its mind that it lends nothing: a message need not wait for it (until
 * a page of an article or a board says either, 問 AI does not send: it would go as 問 AI's own, only reading)
 */
export function useAskPlaceNone(id: string | null | undefined) {
  useEffect(() => {
    if (!id) return;
    lendsNone = id;
    placeChanged();
    return () => { if (lendsNone === id) { lendsNone = null; placeChanged(); } };
  }, [id]);
}
const subscribePlace = (l: () => void) => { placeListeners.add(l); return () => { placeListeners.delete(l); }; };
export function useAskPlaceShown(): AskPlace | null {
  return useSyncExternalStore(subscribePlace, () => place);
}
export function useAskPlaceLendsNone(): string | null {
  return useSyncExternalStore(subscribePlace, () => lendsNone);
}
