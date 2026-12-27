import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { t } from "../i18n";
import { useModalFocus } from "../ui/modal-focus";
import { leaving } from "../ui/leaving";

const SUMMARY_MAX = 1000;

/**
 * how a public article shows on the blog: the date it is published on (the day it is first made public, unless set)
 * and its summary. Neither is an edit: the article's version stays
 */
export function PublicationDialog(props: {
  title: string;
  publishedOn?: string;
  summary?: string;
  busy?: boolean;
  onSave(set: { publishedOn: string | null; summary: string | null }): void;
  onClose(): void;
}) {
  const modalRef = useModalFocus<HTMLFormElement>();
  const [day, setDay] = useState(props.publishedOn ?? "");
  const [summary, setSummary] = useState(props.summary ?? "");
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => () => opener?.focus?.(), [opener]);

  const unchanged = day === (props.publishedOn ?? "") && summary.trim() === (props.summary ?? "");
  const tooLong = summary.trim().length > SUMMARY_MAX;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!unchanged && !tooLong && !props.busy) props.onSave({ publishedOn: day || null, summary: summary.trim() || null });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); props.onClose(); }
  };

  return (
    <div ref={leaving} className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <form ref={modalRef} className="modal" role="dialog" aria-modal="true" aria-labelledby="publication-title" onKeyDown={onKeyDown} onSubmit={submit}>
        <h2 id="publication-title">{t("reader.publicationTitle")}</h2>
        <p className="modal-note">{t("reader.publicationNote", { title: props.title })}</p>
        <label className="modal-field">
          <span>{t("reader.publishedOn")}</span>
          <input autoFocus type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        </label>
        <label className="modal-field">
          <span>{t("reader.summary")}</span>
          <textarea rows={4} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder={t("reader.summaryPlaceholder")} />
        </label>
        {tooLong && <p className="error">{t("reader.summaryMax", { n: SUMMARY_MAX })}</p>}
        <div className="modal-actions">
          <button type="button" onClick={props.onClose}>{t("ui.cancel")}</button>
          <button type="submit" className="primary" disabled={unchanged || tooLong || props.busy}>{t("ui.save")}</button>
        </div>
      </form>
    </div>
  );
}
