import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import type { ArticleListItem } from "@think/shared";
import { NoteIcon } from "../reader/icons";
import { t } from "../i18n";
import { isImeKey } from "../ui/ime";

/** a book's reading notes: one article, or none (a whiteboard is not offered since 2026-11-21) */
export type Notes = { kind: "article"; id: string } | undefined;

interface Option { kind: "article"; id: string; title: string }

const LIMIT = 8;

/** the articles whose title has every word typed, at most LIMIT */
export function notesOptions(articles: ArticleListItem[], query: string): Option[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = (title: string) => words.every((w) => title.toLowerCase().includes(w));
  return articles.filter((a) => hits(a.title)).slice(0, LIMIT).map((a) => ({ kind: "article", id: a.id, title: a.title }));
}

export const notesHref = (n: NonNullable<Notes>) => `/read/${encodeURIComponent(n.id)}`;

/**
 * Shows the chosen notes as a link with 換 and 拿掉, or a field to type in that lists articles to pick from; a pick is
 * saved at once (onPick).
 */
export function NotesPicker({ notes, articles, busy, onPick }: {
  notes: Notes; articles: ArticleListItem[]; busy: boolean; onPick: (n: Notes) => void;
}) {
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (picking) field.current?.focus(); }, [picking]);

  if (notes && !picking) {
    const title = articles.find((a) => a.id === notes.id)?.title;
    return (
      <span className="notes-picker">
        <Link href={notesHref(notes)} className="notes-picker-chosen">
          <NoteIcon />
          <span className="notes-picker-title">{title ?? t("books.article")}</span>
        </Link>
        <button type="button" className="sm" disabled={busy} onClick={() => { setQuery(""); setPicking(true); setOpen(true); }}>{t("books.change")}</button>
        <button type="button" className="ghost icon-only" aria-label={t("books.removeNotes")} title={t("books.removeNotes")} disabled={busy}
          onClick={() => onPick(undefined)}>
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M5 5l10 10M15 5 5 15" /></svg>
        </button>
      </span>
    );
  }

  const found = notesOptions(articles, query);
  const pick = (o: Option) => { setPicking(false); setOpen(false); setQuery(""); onPick({ kind: o.kind, id: o.id }); };
  return (
    <span className="notes-picker">
      <span className="notes-picker-field">
        <input ref={field} value={query} disabled={busy} aria-label={t("books.pickNotes")} placeholder={t("books.findArticle")}
          role="combobox" aria-expanded={open} autoComplete="off"
          onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onKeyDown={(e) => {
            if (isImeKey(e)) return;
            if (e.key === "Escape") { setOpen(false); if (notes) setPicking(false); }
            if (e.key === "Enter") {
              e.preventDefault();
              if (found[0]) pick(found[0]);
            }
          }} />
        {open && (
          <div className="notes-picker-list" role="listbox" aria-label={t("books.notesOptions")}>
            {found.map((o) => (
              <div key={o.id} role="option" aria-selected={false} className="notes-picker-option"
                onMouseDown={(e) => { e.preventDefault(); pick(o); }}>{o.title}</div>
            ))}
            {found.length === 0 && <div className="notes-picker-empty muted">{t("books.notFound")}</div>}
          </div>
        )}
      </span>
      {notes && <button type="button" className="sm" onClick={() => setPicking(false)}>{t("ui.cancel")}</button>}
    </span>
  );
}
