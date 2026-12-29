import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { HighlightSummary, SpaceTargetSummary } from "@think/shared";
import { primaryTargets, SearchResults, useSearch, type SearchTarget } from "./SearchResults";
import { keepSearchQuery, onSearchQuery, searchQuery } from "../shell/search-event";
import { t } from "../i18n";
import { useLeaving } from "../ui/leaving";
import { isImeKey } from "../ui/ime";

/** what the search covers, worded the same wherever it is offered (only to the owner) */
const SEARCH_HINT = t("search.placeholder");

export function SearchIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
    </svg>
  );
}

/**
 * a search box floating over the current page (a native modal dialog: Escape, a press outside or a phone's back
 * closes it; reopened, it shows the last search again); picking a result hands it to `onOpen` and closes. Opened inside a
 * space (`here`), a shared card opens its copy there, and with `onAddHere` a card can be added to that space (with
 * `onAddHighlight`, a highlight; with `onAddBoard`, another space as a board card; with `onAddArticle`, an article as
 * an article card)
 */
export function SearchDialog({ onClose, onOpen, here, onAddHere, onAddHighlight, onAddBoard, boardsHere, onAddArticle, articlesHere }: {
  onClose: () => void; onOpen: (target: SearchTarget) => void; here?: string; onAddHere?: (element: SpaceTargetSummary) => void;
  onAddHighlight?: (highlight: HighlightSummary) => void;
  /** a space found, added to `here` as a board card (白板卡); `boardsHere`: the spaces `here` has a board card of */
  onAddBoard?: (spaceId: string) => void; boardsHere?: ReadonlySet<string>;
  /** an article found, added to `here` as an article card (文章卡); `articlesHere`: the articles `here` has a card of */
  onAddArticle?: (articleId: string) => void; articlesHere?: ReadonlySet<string>;
}) {
  const [q, setQ] = useState(searchQuery);
  const state = useSearch(q);
  const targets = primaryTargets(state, here);
  const [active, setActive] = useState(0);
  // new results start at the top; reset while rendering, not in an effect, which could run after an arrow key
  // pressed right as they arrived and undo it
  const [shownState, setShownState] = useState(state);
  if (shownState !== state) { setShownState(state); setActive(0); }
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialogRefLeaves = useLeaving(dialogRef);

  useEffect(() => { keepSearchQuery(q); }, [q]);
  // a search asked for while the box is open (a result that is a search) is shown in it
  useEffect(() => onSearchQuery((query) => { setQ(query); inputRef.current?.focus(); }), []);
  useEffect(() => {
    listRef.current?.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  }, [active]);
  // focus goes back to what had it (the search button) when the box closes
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    inputRef.current?.focus();
    inputRef.current?.select();
    // closed first: while the modal is open everything outside it is inert, and the focus would drop to the page
    return () => { if (dialog?.open) dialog.close(); before?.focus?.(); };
  }, [before]);

  const open = (target: SearchTarget) => { onClose(); onOpen(target); };

  const onKeyDown = (e: KeyboardEvent) => {
    // kept from the canvas underneath, which has its own uses for these keys
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); onClose(); }
    else if (e.key === "ArrowDown" && targets.length) { e.preventDefault(); setActive((a) => (a + 1) % targets.length); }
    else if (e.key === "ArrowUp" && targets.length) { e.preventDefault(); setActive((a) => (a - 1 + targets.length) % targets.length); }
    else if (e.key === "Enter" && !isImeKey(e) && targets[active]) { e.preventDefault(); open(targets[active]); }
  };

  return (
    // a press on the backdrop is a press on the dialog itself (closedby="any" does this too where it is known)
    <dialog ref={dialogRefLeaves} className="search-dialog" aria-label={t("search.search")} {...{ closedby: "any" }}
      onClose={onClose} onCancel={(e) => { e.preventDefault(); onClose(); }} onKeyDown={onKeyDown}
      onMouseDown={(e: MouseEvent) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="search-dialog-bar">
          <SearchIcon size={18} />
          <input ref={inputRef} type="search" aria-label={t("search.search")} placeholder={SEARCH_HINT}
            enterKeyHint="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />
          {/* Esc on a keyboard; a touch screen has no Esc key, so the word (styles.css) */}
          <button type="button" className="search-dialog-close" aria-label={t("search.close")} title={t("search.close")} onClick={onClose}>
            <span className="search-close-key">Esc</span><span className="search-close-word" aria-hidden="true">{t("ui.cancel")}</span>
          </button>
        </div>
        <div ref={listRef} className="search-dialog-results">
          <SearchResults q={q} state={state} onOpen={open} active={active} here={here}
            onAddHere={onAddHere && ((element) => { onClose(); onAddHere(element); })}
            onAddHighlight={onAddHighlight && ((highlight) => { onClose(); onAddHighlight(highlight); })}
            onAddBoard={onAddBoard && ((spaceId) => { onClose(); onAddBoard(spaceId); })} boardsHere={boardsHere}
            onAddArticle={onAddArticle && ((articleId) => { onClose(); onAddArticle(articleId); })} articlesHere={articlesHere} />
          {state.status === "idle" && <p className="muted search-status">{t("search.hint")}</p>}
        </div>
    </dialog>
  );
}
