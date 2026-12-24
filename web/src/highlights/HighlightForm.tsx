import { useEffect, useState, type FormEvent } from "react";
import {
  DEFAULT_HIGHLIGHT_COLOR, HIGHLIGHT_FIELD_MAX, QUOTE_MAX, type HighlightChange, type HighlightColor, type HighlightInput,
  type HighlightItem,
} from "@think/shared";
import { api } from "../api/client";
import { HighlightColors } from "./HighlightColors";
import { t } from "../i18n";

/** a book in the 書庫 or an article in the reading area, as picked */
interface PickedDoc { kind: "book" | "article"; id: string; title: string }
type SourceMode = "doc" | "typed" | "none";

/** what the form holds */
export interface HighlightDraft {
  quote: string;
  color: HighlightColor;
  mode: SourceMode;
  doc?: PickedDoc;
  where: string;
  source: string;
}

function draftOf(item: HighlightItem | undefined): HighlightDraft {
  if (!item) return { quote: "", color: DEFAULT_HIGHLIGHT_COLOR, mode: "none", where: "", source: "" };
  const { highlight: h, doc } = item;
  return {
    quote: h.quote, color: h.color, where: h.where, source: h.source ?? "",
    mode: h.doc ? "doc" : h.source ? "typed" : "none",
    ...(h.doc ? { doc: { kind: h.doc.kind, id: h.doc.id, title: doc?.title ?? t("highlight.notFound") } } : {}),
  };
}

/** a new highlight from the form; undefined (with why) when it cannot be one */
export function inputOf(d: HighlightDraft): HighlightInput | string {
  const quote = d.quote.trim();
  if (!quote) return t("highlight.quoteRequired");
  if (d.mode === "doc") {
    if (!d.doc) return t("highlight.docRequired");
    return { quote, color: d.color, doc: { kind: d.doc.kind, id: d.doc.id }, ...(d.where.trim() ? { where: d.where.trim() } : {}) };
  }
  if (d.mode === "typed" && d.source.trim()) return { quote, color: d.color, source: d.source.trim() };
  return { quote, color: d.color };
}

/** the form's change to `item` (version `base`): its colour alone when it was made in a reader */
export function changeOf(item: HighlightItem, d: HighlightDraft): HighlightChange | string {
  const base = item.highlight.version;
  if (item.highlight.locator) return { base, color: d.color };
  const input = inputOf(d);
  if (typeof input === "string") return input;
  return { base, quote: input.quote, color: d.color, doc: input.doc ?? null, where: input.where ?? "", source: input.source ?? null };
}

/** picks the book or article a highlight is from, by its name */
function DocPicker({ onPick }: { onPick(doc: PickedDoc): void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<PickedDoc[] | null>(null);
  useEffect(() => {
    const query = q.trim();
    if (!query) { setFound(null); return; }
    let alive = true;
    const timer = window.setTimeout(() => {
      api.search(query, 10).then((r) => {
        if (!alive) return;
        setFound([
          ...(r.books ?? []).map(({ book }) => ({ kind: "book" as const, id: book.bookId, title: book.label })),
          ...(r.articles ?? []).map(({ article }) => ({ kind: "article" as const, id: article.id, title: article.label })),
        ]);
      }, () => { if (alive) setFound([]); });
    }, 200);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [q]);
  return (
    <div className="hl-doc-picker">
      <input type="search" aria-label={t("highlight.searchDoc")} placeholder={t("highlight.searchDocPlaceholder")} value={q} onChange={(e) => setQ(e.target.value)} />
      {found && (
        <ul className="hl-doc-results" aria-label={t("highlight.docs")}>
          {found.length === 0 && <li className="muted">{t("highlight.noDoc")}</li>}
          {found.map((d) => (
            <li key={`${d.kind}:${d.id}`}>
              <button type="button" onClick={() => onPick(d)}>
                <span className="hl-doc-kind">{d.kind === "book" ? t("highlight.book") : t("highlight.article")}</span>{d.title}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * A highlight typed in by hand (from a paper book, say): its quote, what it is from (a book or article here, with where
 * in it; a source typed out; or nothing) and its colour. Editing one made in a reader changes its colour alone: its
 * quote and source are the book's or article's.
 */
export function HighlightForm({ item, submitLabel, onSubmit, onCancel }: {
  item?: HighlightItem;
  submitLabel: string;
  /** an error message to show, or nothing when it went through */
  onSubmit(draft: HighlightDraft): Promise<string | undefined>;
  onCancel(): void;
}) {
  const [d, setD] = useState(() => draftOf(item));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // the highlight as it is now, when it was changed elsewhere meanwhile: taken while rendering, so the message saying
  // so (set right after) is not wiped
  const [shown, setShown] = useState(item);
  if (shown !== item) { setShown(item); setD(draftOf(item)); }
  const locked = !!item?.highlight.locator;
  const set = (patch: Partial<HighlightDraft>) => { setD((x) => ({ ...x, ...patch })); setError(null); };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!locked) {
      const checked = inputOf(d);
      if (typeof checked === "string") { setError(checked); return; }
    }
    setBusy(true);
    const failed = await onSubmit(d);
    setBusy(false);
    if (failed) setError(failed);
  };

  return (
    <form className="hl-form" onSubmit={(e) => void submit(e)}>
      <label className="modal-field">
        <span>{t("highlight.quote")}</span>
        <textarea autoFocus={!locked} rows={5} maxLength={QUOTE_MAX} value={d.quote} disabled={locked} placeholder={t("highlight.quotePlaceholder")}
          onChange={(e) => set({ quote: e.target.value })} />
      </label>
      {locked && <p className="modal-note">{t("highlight.lockedNote")}</p>}
      <fieldset className="hl-source" disabled={locked}>
        <legend>{t("highlight.source")}</legend>
        <div className="hl-source-modes" role="radiogroup" aria-label={t("highlight.source")}>
          {([["doc", t("highlight.fromDoc")], ["typed", t("highlight.typed")], ["none", t("highlight.none")]] as const).map(([mode, label]) => (
            <label key={mode}>
              <input type="radio" name="hl-source" checked={d.mode === mode} onChange={() => set({ mode })} />{label}
            </label>
          ))}
        </div>
        {d.mode === "doc" && (d.doc ? (
          <div className="hl-doc-picked">
            <span className="hl-doc-kind">{d.doc.kind === "book" ? t("highlight.book") : t("highlight.article")}</span>
            <span className="hl-doc-title">{d.doc.title}</span>
            {!locked && <button type="button" className="link" onClick={() => set({ doc: undefined })}>{t("highlight.change")}</button>}
          </div>
        ) : <DocPicker onPick={(doc) => set({ doc })} />)}
        {d.mode === "doc" && (
          <label className="modal-field">
            <span>{t("highlight.whereOptional")}</span>
            <input value={d.where} maxLength={HIGHLIGHT_FIELD_MAX} placeholder={t("highlight.whereExample")} onChange={(e) => set({ where: e.target.value })} />
          </label>
        )}
        {d.mode === "typed" && (
          <label className="modal-field">
            <span>{t("highlight.source")}</span>
            <input value={d.source} maxLength={HIGHLIGHT_FIELD_MAX} placeholder={t("highlight.sourceExample")} onChange={(e) => set({ source: e.target.value })} />
          </label>
        )}
      </fieldset>
      <div className="modal-field">
        <span>{t("highlight.color")}</span>
        <HighlightColors value={d.color} onChange={(color) => set({ color })} />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button type="button" onClick={onCancel}>{t("ui.cancel")}</button>
        <button type="submit" className="primary" disabled={busy}>{submitLabel}</button>
      </div>
    </form>
  );
}
