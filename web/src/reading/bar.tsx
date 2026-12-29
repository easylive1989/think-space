import { useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { findText } from "../books/find-text";
import type { FindResult, ReaderControl } from "../books/reader-types";
import { t } from "../i18n";
import { isImeKey } from "../ui/ime";

// What the bar of a PDF and that of an e-book have in common: the page, the zoom and the search in it.

/** the page shown, of how many; a number typed goes there */
export function PageBox({ page, pages, onGo }: { page: number | undefined; pages: number; onGo(page: number): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const go = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const n = Number(draft);
    if (Number.isInteger(n) && n >= 1) onGo(n);
    setDraft(null);
    e.currentTarget.querySelector("input")?.blur();
  };
  return (
    <form className="book-page" onSubmit={go}>
      <input aria-label={t("books.page")} inputMode="numeric" enterKeyHint="go" autoComplete="off"
        value={draft ?? String(page ?? 1)} onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => { setDraft(e.target.value); e.target.select(); }} onBlur={() => setDraft(null)} />
      <span className="book-pages">/ {pages}</span>
    </form>
  );
}

export function ZoomButtons({ scale, small = false, onZoom }: { scale: number; small?: boolean; onZoom(step: 1 | -1): void }) {
  const size = small ? { className: "sm" } : {};
  return (
    <div className="book-zoom" role="group" aria-label={t("diagram.zoom")}>
      <button type="button" {...size} aria-label={t("diagram.zoomOut")} onClick={() => onZoom(-1)}>−</button>
      <span className="book-zoom-value">{scale}%</span>
      <button type="button" {...size} aria-label={t("diagram.zoomIn")} onClick={() => onZoom(1)}>+</button>
    </div>
  );
}

/** the search in what is read: the browser's own cannot see pages not drawn yet */
export function useReaderFind(control: RefObject<ReaderControl | null>, onOpen?: () => void) {
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<FindResult | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const open = () => {
    setFinding(true);
    setFound(null);
    onOpen?.();
    requestAnimationFrame(() => box.current?.select());
  };
  const close = () => {
    setFinding(false);
    setFound(null);
    control.current?.closeFind();
  };
  const find = (q: string, again = false, previous = false) => {
    if (q.trim()) control.current?.find(q, { again, previous });
    else { control.current?.closeFind(); setFound(null); }
  };
  return { finding, query, setQuery, found, setFound, box, open, close, toggle: () => (finding ? close() : open()), find };
}

export function ReaderFindBar({ search, label }: { search: ReturnType<typeof useReaderFind>; label: string }) {
  const { query, setQuery, found, box, close, find } = search;
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isImeKey(e)) return;
    if (e.key === "Enter") { e.preventDefault(); find(query, true, e.shiftKey); }
    if (e.key === "Escape") { e.preventDefault(); close(); }
  };
  return (
    <div className="book-find" role="search">
      <input ref={box} type="search" aria-label={label} placeholder={label} value={query} autoFocus
        onChange={(e) => { setQuery(e.target.value); find(e.target.value); }} onKeyDown={onKey} />
      <span className="book-find-count" role="status">{findText(found, query)}</span>
      <button type="button" aria-label={t("books.prev")} disabled={!found?.total} onClick={() => find(query, true, true)}>↑</button>
      <button type="button" aria-label={t("books.next")} disabled={!found?.total} onClick={() => find(query, true, false)}>↓</button>
      <button type="button" className="ghost" aria-label={t("books.closeSearch")} onClick={close}>×</button>
    </div>
  );
}
