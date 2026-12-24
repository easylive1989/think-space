import { useEffect, useId, useRef } from "react";
import { t } from "../i18n";

/** a modal <dialog> that asks before a delete: 取消 has the focus, so Enter does not delete; Esc or outside it cancels */
export function ConfirmDialog({ title, body, confirm, onConfirm, onClose }: {
  title: string; body?: string; confirm: string; onConfirm(): void; onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const before = document.activeElement as HTMLElement | null;
    if (!el.open) el.showModal();
    return () => { if (el.open) el.close(); before?.focus?.(); };
  }, []);
  return (
    <dialog ref={dialog} className="modal trash-confirm" aria-labelledby={`${id}-title`} {...(body ? { "aria-describedby": `${id}-body` } : {})}
      {...{ closedby: "any" }} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
      <div className="trash-confirm-body">
        <h2 id={`${id}-title`}>{title}</h2>
        {body && <p id={`${id}-body`}>{body}</p>}
        <div className="modal-actions">
          <button type="button" autoFocus onClick={() => dialog.current?.close()}>{t("ui.cancel")}</button>
          <button type="button" className="danger" onClick={onConfirm}>{confirm}</button>
        </div>
      </div>
    </dialog>
  );
}
