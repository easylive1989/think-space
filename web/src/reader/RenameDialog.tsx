import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { t } from "../i18n";
import { leaving } from "../ui/leaving";

/**
 * a new title for an article only read here (a PDF or an HTML article: its words are its file's, its title is not).
 * problem: why the last save was refused, shown in the dialog (it stays open to try again)
 */
export function RenameDialog(props: { title: string; busy?: boolean; problem?: string | null; onSave(title: string): void; onClose(): void }) {
  const [title, setTitle] = useState(props.title);
  // what had the focus before this took it, to hand it back
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => () => opener?.focus?.(), [opener]);

  const typed = title.trim();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (typed && typed !== props.title && !props.busy) props.onSave(typed);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); props.onClose(); }
  };

  return (
    <div ref={leaving} className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby="rename-article-title" onKeyDown={onKeyDown} onSubmit={submit}>
        <h2 id="rename-article-title">{t("reader.renameTitle")}</h2>
        <label className="modal-field">
          <span>{t("reader.titleLabel")}</span>
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        {props.problem && <p className="error" role="alert">{props.problem}</p>}
        <div className="modal-actions">
          <button type="button" onClick={props.onClose}>{t("ui.cancel")}</button>
          <button type="submit" className="primary" disabled={!typed || typed === props.title || props.busy}>{t("ui.save")}</button>
        </div>
      </form>
    </div>
  );
}
