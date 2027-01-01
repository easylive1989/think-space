import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { SpaceRecord } from "@think/shared";
import { api } from "../api/client";
import { choiceWords, markedParts, matchesWords } from "./folder-tree";
import { t } from "../i18n";
import { useLeaving } from "../ui/leaving";
import { isImeKey } from "../ui/ime";

// DEMO prototype: nothing is saved yet
export function PlaceArticleDialog({ title, on, onClose }: { title: string; on: string[]; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const leaves = useLeaving(dialog);
  const ids = useId();
  const [spaces, setSpaces] = useState<SpaceRecord[] | null>(null);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [sent, setSent] = useState<SpaceRecord | null>(null);
  useLayoutEffect(() => { if (!dialog.current!.open) dialog.current!.showModal(); }, []);
  useEffect(() => { void api.listSpaces().then((all) => setSpaces(all.filter((s) => !s.kind).sort((a, b) => b.updatedAt - a.updatedAt))); }, []);
  const words = choiceWords(query);
  const found = (spaces ?? []).filter((s) => !words.length || matchesWords(s.name, words));
  const open = found.filter((s) => !on.includes(s.name));
  const chosen = open.find((s) => s.id === picked) ?? open[0];
  const step = (by: number) => { const n = open[open.indexOf(chosen!) + by]; if (n) setPicked(n.id); };
  const key = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); step(1); } else if (e.key === "ArrowUp") { e.preventDefault(); step(-1); }
    else if (e.key === "Enter" && isImeKey(e)) e.preventDefault();
    else if (e.key === "Escape" && query) { e.preventDefault(); e.stopPropagation(); setQuery(""); }
  };
  const close = () => dialog.current?.close();
  return (
    <dialog ref={leaves} className="modal quote-dialog" aria-labelledby={`${ids}-t`} {...{ closedby: "any" }} onClose={onClose}>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); if (chosen) setSent(chosen); }}>
        <h2 id={`${ids}-t`}>插入白板</h2>
        {sent ? (
          <p className="modal-note" role="status">已把「{title}」放進「{sent.name}」，在現有內容的右邊。{" "}<a className="button-link sm" href={`/s/${sent.id}`}>{t("reader.openBoard")}</a></p>
        ) : <>
          <p className="modal-note">把「{title}」變成一張文章卡，放進選的白板。</p>
          <div className="modal-field quote-articles">
            <div className="move-search">
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="m13 13 4 4" /></svg>
              <input type="search" autoFocus aria-label="白板" placeholder="找白板…" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={key} />
            </div>
            <div role="listbox" aria-label="白板" className="move-list quote-article-list">
              {found.length === 0 && spaces && <p className="empty-note move-empty">找不到符合「{query}」的白板</p>}
              {found.map((s) => {
                const here = on.includes(s.name);
                return <div key={s.id} role="option" className="move-option" aria-selected={s === chosen} aria-disabled={here || undefined} onClick={() => { if (!here) setPicked(s.id); }}>
                  <span className="move-label">{markedParts(s.name, words).map((p, i) => p.marked ? <mark key={i}>{p.text}</mark> : p.text)}</span>
                  {here && <span className="move-here">已在此白板</span>}
                </div>;
              })}
            </div>
          </div>
        </>}
        <div className="modal-actions">
          {sent ? <button type="button" className="primary" onClick={close}>{t("reader.done")}</button> : <>
            <button type="button" onClick={close}>{t("ui.cancel")}</button>
            <button type="submit" className="primary" disabled={!chosen}>{t("cards.placeAction")}</button></>}
        </div>
      </form>
    </dialog>
  );
}
