import { useCallback, useEffect, useRef, useState } from "react";
import { QUOTE_MAX, type HighlightColor, type HighlightInput, type HighlightItem, type HighlightRecord } from "@think/shared";
import { api, ApiError } from "../api/client";
import { t } from "../i18n";
import { confirmFirst } from "../ui/confirm";

/** as much of selected text as a highlight keeps (a whole chapter selected is more than the server takes) */
export const clipQuote = (text: string) => Array.from(text.trim()).slice(0, QUOTE_MAX).join("");

/** a write that did not happen, as a sentence */
export function highlightFailure(err: unknown, what: string): string {
  if (err instanceof ApiError && err.code === "highlight_not_found") return t("highlight.deleted");
  return t("highlight.retryLater", { what });
}

/** the same words at the same place of the same book or article */
export function sameWords(h: Pick<HighlightRecord, "quote" | "doc" | "locator">, input: HighlightInput): boolean {
  if (!h.doc || h.doc.id !== input.doc?.id || h.quote !== input.quote || !h.locator || !input.locator) return false;
  const a = h.locator;
  const b = input.locator;
  if (a.kind === "pdf") return b.kind === "pdf" && a.page === b.page && (a.offset ?? 0) === (b.offset ?? 0);
  if (a.kind === "epub") return b.kind === "epub" && a.cfi === b.cfi;
  return b.kind === "article" && a.start === b.start && a.prefix === b.prefix && a.suffix === b.suffix;
}

/** what a reader keeps of its book's or article's highlights, and what it does with them */
export interface DocHighlights {
  /** in the order they were made; null while read, "error" when they cannot be */
  items: HighlightItem[] | null | "error";
  /** what went wrong last, for the reader to say */
  notice: string | null;
  dismiss(): void;
  /** says what went wrong before anything was asked of the server */
  say(text: string): void;
  /** makes one; refused (thrown) as the server refuses it, and nothing is said */
  create(input: HighlightInput): Promise<HighlightItem>;
  /** makes one, saying so when it could not be */
  add(input: HighlightInput): void;
  /** to another colour, from the version shown: one changed elsewhere meanwhile is shown as it is now */
  recolor(item: HighlightItem, color: HighlightColor): void;
  /** deletes it with every card of it, once told which spaces lose one (none: at once) */
  remove(item: HighlightItem): void;
  /** reads one again (it was put into a space) */
  refresh(id: string): void;
}

/**
 * A book's or article's highlights, read as it opens (none: nothing open), and changed from the reader. `onCards` is
 * told when cards of them left spaces (what mentions the book or article changed).
 */
export function useDocHighlights(docId: string | undefined, onCards?: () => void): DocHighlights {
  // whose they are: those of the one left are not shown for the one opened, nor is an answer about them put among its
  const [state, setState] = useState<{ doc: string | undefined; items: HighlightItem[] | null | "error" }>({ doc: docId, items: null });
  const items = state.doc === docId ? state.items : null;
  const [notice, setNotice] = useState<string | null>(null);
  const cardsLeft = useRef(onCards);
  cardsLeft.current = onCards;
  const open = useRef(docId);
  open.current = docId;
  const shown = useRef(items);
  shown.current = items;
  /** says what went wrong, while what it went wrong for is still open */
  const sayFor = (doc: string | undefined, text: string) => { if (open.current === doc) setNotice(text); };

  useEffect(() => {
    setState({ doc: docId, items: null });
    setNotice(null);
    if (!docId) return;
    let alive = true;
    api.listHighlights(docId).then((list) => { if (alive) setState({ doc: docId, items: list }); },
      () => { if (alive) setState({ doc: docId, items: "error" }); });
    return () => { alive = false; };
  }, [docId]);

  const put = (item: HighlightItem) => setState((s) => {
    if (!Array.isArray(s.items) || item.highlight.doc?.id !== s.doc) return s;
    const list = s.items;
    return {
      doc: s.doc,
      items: list.some((i) => i.highlight.id === item.highlight.id)
        ? list.map((i) => (i.highlight.id === item.highlight.id ? item : i))
        : [...list, item],
    };
  });
  const drop = (id: string) => setState((s) => (Array.isArray(s.items) ? { doc: s.doc, items: s.items.filter((i) => i.highlight.id !== id) } : s));

  const create = useCallback(async (input: HighlightInput) => {
    // the same words of it highlighted again (or sent to a space) are the highlight they already are, in the colour asked
    const same = Array.isArray(shown.current) ? shown.current.find((i) => sameWords(i.highlight, input)) : undefined;
    if (same) {
      if (!input.color || same.highlight.color === input.color) return same;
      const item = await api.editHighlight(same.highlight.id, { base: same.highlight.version, color: input.color });
      put(item);
      return item;
    }
    const item = await api.createHighlight(input);
    put(item);
    return item;
  }, []);

  const add = useCallback((input: HighlightInput) => {
    setNotice(null);
    create(input).catch((err) => sayFor(input.doc?.id, highlightFailure(err, t("highlight.notDrawn"))));
  }, [create]);

  const recolor = useCallback((item: HighlightItem, color: HighlightColor) => {
    if (item.highlight.color === color) return;
    setNotice(null);
    api.editHighlight(item.highlight.id, { base: item.highlight.version, color }).then(put, (err) => {
      const now = err instanceof ApiError && err.code === "conflict" ? (err.body as { highlight?: HighlightItem } | null)?.highlight : undefined;
      if (now) {
        // nothing is written over a change made elsewhere: it is shown as it is now, to choose again
        put(now);
        sayFor(item.highlight.doc?.id, t("highlight.changedColor"));
      } else if (err instanceof ApiError && err.status === 404) {
        drop(item.highlight.id);
        sayFor(item.highlight.doc?.id, t("highlight.deleted"));
      } else {
        sayFor(item.highlight.doc?.id, highlightFailure(err, t("highlight.colorNotChanged")));
      }
    });
  }, []);

  const remove = useCallback(async (item: HighlightItem) => {
    const spaces = item.placements.map((p) => p.spaceName);
    if (spaces.length > 0
      && !(await confirmFirst(t("highlight.placedDelete", { n: spaces.length, boards: spaces.join(t("ui.listSep")) }), t("ui.delete")))) return;
    setNotice(null);
    api.deleteHighlight(item.highlight.id).then(({ removed }) => {
      drop(item.highlight.id);
      if (removed.length > 0) cardsLeft.current?.();
    }, (err) => {
      if (err instanceof ApiError && err.status === 404) drop(item.highlight.id);
      else sayFor(item.highlight.doc?.id, highlightFailure(err, t("highlight.notDeleted")));
    });
  }, []);

  const refresh = useCallback((id: string) => {
    api.getHighlight(id).then(put, (err) => { if (err instanceof ApiError && err.status === 404) drop(id); });
  }, []);

  const dismiss = useCallback(() => setNotice(null), []);
  const say = useCallback((text: string) => setNotice(text), []);
  return { items, notice, dismiss, say, create, add, recolor, remove, refresh };
}
