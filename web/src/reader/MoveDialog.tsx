import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { FolderRecord } from "@think/shared";
import { choiceWords, folderPath, markedParts, matchesWords, moveChoices, type Dragged, type FolderChoice } from "./folder-tree";
import { FolderLook } from "./icons";
import { recentFolders, rememberRecentFolder } from "./recent-folders";
import { t } from "../i18n";
import { useLeaving } from "../ui/leaving";
import { isImeKey } from "../ui/ime";

/** one place in the list: a folder, or null for 未分類 (an article) or 最上層 (a folder) */
interface Place { key: string; id: string | null; choice?: FolderChoice; recent?: boolean }

const Marked = ({ text, words }: { text: string; words: string[] }) => (
  <>{markedParts(text, words).map((p, i) => p.marked ? <mark key={i}>{p.text}</mark> : p.text)}</>
);

const ClockIcon = () => (
  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="10" cy="10" r="7" /><path d="M10 6.5V10l2.5 1.5" />
  </svg>
);

/**
 * asks which folder an article (or 未分類) or a folder (or 最上層) goes to; folderId is where it is now.
 * A search box over every folder by its path, the ones moved into last on top; ↑↓ choose, Enter or a press moves.
 * A modal <dialog>: Escape (once the search is empty), a press outside or 取消 closes it.
 */
export function MoveDialog(props: {
  moving: Dragged;
  title: string;
  folders: FolderRecord[];
  folderId?: string;
  /** into: a folder, or null for 未分類 (an article) or 最上層 (a folder) */
  onMove(into: string | null): void;
  onClose(): void;
}) {
  const { moving, folders, onMove, onClose } = props;
  const here = props.folderId ?? null;
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogLeaves = useLeaving(dialog);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const ids = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  // what had the focus before this took it, to hand it back
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => () => opener?.focus?.(), [opener]);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    input.current?.focus();
  }, []);

  const noFolder = moving.type === "folder" ? t("reader.top") : t("reader.uncategorized");
  const words = choiceWords(query);
  const choices = useMemo(() => moveChoices(moving, folders), [moving, folders]);
  const recent = useMemo(() => {
    const byId = new Map(choices.map((c) => [c.id, c]));
    return recentFolders().map((id) => byId.get(id)).filter((c): c is FolderChoice => !!c && c.id !== here);
  }, [choices, here]);

  const all: Place[] = [{ key: "none", id: null }, ...choices.map((c) => ({ key: c.id, id: c.id, choice: c }))];
  const found = words.length ? all.filter((p) => matchesWords(p.choice?.label ?? noFolder, words)) : all;
  const places: Place[] = words.length ? found : [...recent.map((c) => ({ key: `recent-${c.id}`, id: c.id, choice: c, recent: true })), ...all];
  const canPick = (p: Place | undefined) => !!p && p.id !== here;
  const firstPick = Math.max(0, places.findIndex(canPick));
  const at = canPick(places[active]) ? active : firstPick;

  // a new search starts at the first that can be chosen; the one chosen stays in view
  useEffect(() => setActive(firstPick), [query]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [at, query]);

  const pick = (p: Place | undefined) => {
    if (!canPick(p)) return;
    if (p!.id) rememberRecentFolder(p!.id);
    onMove(p!.id);
  };
  const step = (by: 1 | -1) => {
    for (let i = at + by; i >= 0 && i < places.length; i += by) if (canPick(places[i])) { setActive(i); return; }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); step(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); step(-1); }
    else if (e.key === "Enter") { e.preventDefault(); if (!isImeKey(e)) pick(places[at]); }
    // Escape clears the search first; with nothing typed it closes the dialog
    else if (e.key === "Escape" && query) { e.preventDefault(); e.stopPropagation(); setQuery(""); }
  };
  // a press on the backdrop is a press on the dialog itself; closedby="any" does this where it is known
  const outside = (e: React.MouseEvent) => { if (e.target === e.currentTarget) dialog.current?.close(); };

  const option = (p: Place, i: number) => {
    const c = p.choice;
    const isHere = p.id === here;
    const label = c?.label ?? noFolder;
    return (
      <div key={p.key} id={`${ids}-${i}`} role="option" className="move-option" aria-selected={i === at}
        aria-label={isHere ? t("reader.moveHereLabel", { name: label }) : label} aria-disabled={isHere || undefined}
        onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (!isHere && i !== at) setActive(i); }} onClick={() => pick(p)}>
        {p.recent
          ? <span className="move-icon" aria-hidden="true"><ClockIcon /></span>
          : <span className="tree-icon" data-kind="folder" data-color={c?.folder.color} data-icon={c?.folder.icon} aria-hidden="true"><FolderLook icon={c?.folder.icon} /></span>}
        <span className="move-label">
          {c && c.above.length > 0 && <span className="move-above"><Marked text={`${c.above.join(" › ")} › `} words={words} /></span>}
          <span className="move-name"><Marked text={c?.name ?? noFolder} words={words} /></span>
        </span>
        {isHere && <span className="move-here">{t("reader.moveHere")}</span>}
      </div>
    );
  };

  const where = here ? folderPath(here, folders).join(" › ") : noFolder;
  const grouped = !words.length && recent.length > 0;
  return (
    <dialog ref={dialogLeaves} className="modal move-dialog" aria-labelledby={`${ids}-title`} {...{ closedby: "any" }}
      onClose={onClose} onClick={outside}>
      <div className="move-body">
        <h2 id={`${ids}-title`}>{t("reader.moveToFolder")}</h2>
        <p className="modal-note">{t("reader.moveFrom", { name: props.title, where })}</p>
        <div className="move-search">
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <circle cx="9" cy="9" r="5.5" /><path d="m13 13 4 4" />
          </svg>
          <input ref={input} type="search" role="combobox" aria-label={t("reader.moveLabel")} aria-expanded="true" aria-autocomplete="list"
            aria-controls={`${ids}-list`} aria-activedescendant={places.length ? `${ids}-${at}` : undefined}
            placeholder={t("reader.moveSearch")} value={query} enterKeyHint="go" autoComplete="off" spellCheck={false}
            onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown} />
        </div>
        {places.length === 0
          ? <p className="empty-note move-empty" role="status">{t("reader.moveNone", { query: query.trim() })}</p>
          : (
            <div ref={list} id={`${ids}-list`} role="listbox" aria-label={t("reader.moveLabel")} className="move-list">
              {grouped
                ? <>
                  <div role="group" aria-labelledby={`${ids}-recent`}>
                    <div id={`${ids}-recent`} className="move-heading">{t("reader.moveRecent")}</div>
                    {places.slice(0, recent.length).map(option)}
                  </div>
                  <div role="group" aria-labelledby={`${ids}-all`}>
                    <div id={`${ids}-all`} className="move-heading">{t("reader.moveAll")}</div>
                    {places.slice(recent.length).map((p, i) => option(p, i + recent.length))}
                  </div>
                </>
                : places.map(option)}
            </div>
          )}
        <div className="modal-actions">
          <span className="move-keys" aria-hidden="true">{t("reader.moveKeys")}</span>
          <button type="button" onClick={() => dialog.current?.close()}>{t("ui.cancel")}</button>
        </div>
      </div>
    </dialog>
  );
}
