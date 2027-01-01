import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { SpaceRecord } from "@think/shared";
import { api, ApiError } from "../api/client";
import { choiceWords, markedParts, matchesWords } from "./folder-tree";
import { t } from "../i18n";
import { useLeaving } from "../ui/leaving";
import { isImeKey } from "../ui/ime";

/**
 * 插入白板 (an article's ⋯): puts the article on a free board, as a 文章卡 to the right of what the board holds. The
 * boards, changed last first, found by their names; one that shows the article already says so and cannot be chosen.
 * A modal <dialog>: Escape (once the search is empty), a press outside or 取消 closes it, but not while it sends.
 */
export function PlaceArticleDialog({ articleId, title, onClose }: { articleId: string; title: string; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogLeaves = useLeaving(dialog);
  const list = useRef<HTMLDivElement>(null);
  const ids = useId();
  const [boards, setBoards] = useState<SpaceRecord[] | null>(null);
  /** the boards with a card of it */
  const [on, setOn] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<SpaceRecord | null>(null);

  // what had the focus before this took it, to hand it back
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => () => opener?.focus?.(), [opener]);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  useEffect(() => {
    let alive = true;
    // where it is already only marks the list: unknown, the server still refuses a second card
    const shownOn = api.articleRelations(articleId).then(
      (r) => new Set(r.mentionedBy.flatMap((m) => (m.status === "ok" && m.kind === "reading" ? [m.spaceId] : []))),
      () => new Set<string>(),
    );
    Promise.all([api.listSpaces(), shownOn]).then(([all, shown]) => {
      if (!alive) return;
      setOn(shown);
      // no other kind of board holds cards
      setBoards(all.filter((s) => !s.kind).sort((a, b) => b.updatedAt - a.updatedAt));
    }, () => { if (alive) setError(t("reader.boardsFailed")); });
    return () => { alive = false; };
  }, [articleId]);

  const words = choiceWords(query);
  const found = (boards ?? []).filter((b) => !words.length || matchesWords(b.name, words));
  const open = found.filter((b) => !on.has(b.id));
  // what is chosen stays chosen while it is listed; else the first that can be
  const chosen = open.find((b) => b.id === picked) ?? open[0];
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [chosen?.id]);

  async function place(e: FormEvent) {
    e.preventDefault();
    if (!chosen || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.placeArticle(chosen.id, articleId);
      setPlaced(chosen);
    } catch (err) {
      // there already (an earlier try that did land, or another tab's): what was asked
      if (err instanceof ApiError && err.code === "already_in_space") setPlaced(chosen);
      else setError(err instanceof ApiError && err.status === 404 && err.code === "not_found" ? t("reader.placeBoardGone") : t("reader.notPlaced"));
    } finally {
      setBusy(false);
    }
  }

  const step = (by: 1 | -1) => {
    const next = chosen && open[open.indexOf(chosen) + by];
    if (next) setPicked(next.id);
  };
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); step(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); step(-1); }
    // Enter puts it on the one chosen, but not while 注音 or another input method is still choosing its words
    else if (e.key === "Enter" && isImeKey(e)) e.preventDefault();
    // Escape clears the search first; with nothing typed it closes the dialog
    else if (e.key === "Escape" && query) { e.preventDefault(); e.stopPropagation(); setQuery(""); }
  };
  const close = () => { if (!busy) dialog.current?.close(); };
  // a press on the backdrop is a press on the dialog itself; closedby="any" does this where it is known
  const outside = (e: React.MouseEvent) => { if (e.target === e.currentTarget) close(); };

  const option = (b: SpaceRecord) => {
    const here = on.has(b.id);
    return (
      <div key={b.id} id={`${ids}-${b.id}`} role="option" className="move-option" aria-selected={b === chosen} aria-disabled={here || undefined}
        onMouseDown={(e) => e.preventDefault()} onClick={() => { if (!here && !busy) setPicked(b.id); }}>
        <span className="move-label">{markedParts(b.name, words).map((p, i) => p.marked ? <mark key={i}>{p.text}</mark> : p.text)}</span>
        {here && <span className="move-here">{t("search.inBoard")}</span>}
      </div>
    );
  };

  return (
    <dialog ref={dialogLeaves} className="modal quote-dialog" aria-labelledby={`${ids}-title`} {...{ closedby: "any" }}
      onClose={onClose} onCancel={(e) => { if (busy) e.preventDefault(); }} onClick={outside}>
      <form onSubmit={(e) => void place(e)}>
        <h2 id={`${ids}-title`}>{t("reader.placeTitle")}</h2>
        {placed ? (
          <p className="modal-note" role="status">
            {t("reader.placedOnBoard", { title, name: placed.name })}{" "}
            <a href={`/s/${placed.id}`} className="button-link sm">{t("reader.openBoard")}</a>
          </p>
        ) : boards?.length === 0 ? <p className="modal-note">{t("reader.noFreeBoards")}</p> : (
          <>
            <p className="modal-note">{t("reader.placeNote", { title })}</p>
            <div className="modal-field quote-articles">
              <div className="move-search">
                <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                  <circle cx="9" cy="9" r="5.5" /><path d="m13 13 4 4" />
                </svg>
                <input type="search" role="combobox" aria-label={t("reader.board")} aria-expanded="true" aria-autocomplete="list"
                  aria-controls={`${ids}-list`} aria-activedescendant={chosen ? `${ids}-${chosen.id}` : undefined} autoFocus
                  placeholder={t("reader.findBoard")} value={query} enterKeyHint="send" autoComplete="off" spellCheck={false} disabled={busy}
                  onChange={(e) => setQuery(e.target.value)} onKeyDown={onSearchKey} />
              </div>
              {boards && (found.length === 0
                ? <p className="empty-note move-empty" role="status">{t("reader.noBoardFound", { query: query.trim() })}</p>
                : <div ref={list} id={`${ids}-list`} role="listbox" aria-label={t("reader.board")} className="move-list quote-article-list">{found.map(option)}</div>)}
            </div>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="modal-actions">
          {placed ? <button type="button" className="primary" onClick={close}>{t("reader.done")}</button> : (
            <>
              <button type="button" onClick={close} disabled={busy}>{t("ui.cancel")}</button>
              <button type="submit" className="primary" disabled={!chosen || busy}>{t("cards.placeAction")}</button>
            </>
          )}
        </div>
      </form>
    </dialog>
  );
}
