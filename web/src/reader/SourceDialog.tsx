import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { t } from "../i18n";
import { useModalFocus } from "../ui/modal-focus";
import { leaving } from "../ui/leaving";

/**
 * where an article came from: a note brought over from elsewhere gets the page's address, and an emptied field makes
 * it a note again. problem: why the last save was refused, shown in the dialog (it stays open to try another)
 */
export function SourceDialog(props: {
  title: string;
  sourceUrl?: string;
  problem?: string | null;
  busy?: boolean;
  /** url: an address, or null for none */
  onSave(url: string | null): void;
  onClose(): void;
}) {
  const modalRef = useModalFocus<HTMLFormElement>();
  const [url, setUrl] = useState(props.sourceUrl ?? "");

  // what had the focus before this took it (autoFocus focuses before any effect runs), to hand it back
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => () => opener?.focus?.(), [opener]);

  const typed = url.trim();
  const unchanged = typed === (props.sourceUrl ?? "");
  const valid = typed === "" || /^https?:\/\/\S+$/i.test(typed);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!unchanged && valid && !props.busy) props.onSave(typed || null);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); props.onClose(); }
  };

  return (
    <div ref={leaving} className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <form ref={modalRef} className="modal" role="dialog" aria-modal="true" aria-labelledby="source-title" onKeyDown={onKeyDown} onSubmit={submit}>
        <h2 id="source-title">{t("reader.sourceUrlTitle")}</h2>
        <p className="modal-note">{t("reader.sourceNote", { title: props.title })}</p>
        <label className="modal-field">
          <span>{t("reader.url")}</span>
          <input autoFocus type="url" inputMode="url" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        {!valid && <p className="error">{t("reader.urlInvalid")}</p>}
        {props.problem && <p className="error" role="alert">{props.problem}</p>}
        <div className="modal-actions">
          <button type="button" onClick={props.onClose}>{t("ui.cancel")}</button>
          <button type="submit" className="primary" disabled={unchanged || !valid || props.busy}>{t("ui.save")}</button>
        </div>
      </form>
    </div>
  );
}
