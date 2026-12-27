import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import type { SpaceGroupRecord } from "@think/shared";
import { api } from "../api/client";
import { t } from "../i18n";
import { useModalFocus } from "../ui/modal-focus";
import { confirmFirst } from "../ui/confirm";
import { leaving } from "../ui/leaving";

/** a box over the bookshelf for creating a group, or renaming one when `group` is given */
export function GroupDialog({ group, onClose, onSaved, onDeleted }: {
  group?: SpaceGroupRecord; onClose: () => void; onSaved: (group: SpaceGroupRecord) => void;
  /** offers 刪除 group when renaming one */
  onDeleted?: () => void;
}) {
  const modalRef = useModalFocus<HTMLFormElement>();
  const [name, setName] = useState(group?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<"save" | "delete" | null>(null);

  useEffect(() => {
    // focus goes back to what had it (新增 group or the section's 編輯) when the box closes
    const before = document.activeElement as HTMLElement | null;
    return () => before?.focus?.();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setFailed(null);
    try {
      onSaved(group ? await api.updateGroup(group.id, { name: name.trim() }) : await api.createGroup(name.trim()));
    } catch {
      setFailed("save");
      setBusy(false);
    }
  }

  async function remove() {
    if (busy || !group || !onDeleted) return;
    if (!(await confirmFirst(t("pages.deleteGroupConfirm", { name: group.name }), t("ui.delete")))) return;
    setBusy(true);
    setFailed(null);
    try {
      await api.deleteGroup(group.id);
      onDeleted();
    } catch {
      setFailed("delete");
      setBusy(false);
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };

  return (
    <div ref={leaving} className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form ref={modalRef} className="modal" role="dialog" aria-modal="true" aria-labelledby="group-dialog-title" onKeyDown={onKeyDown} onSubmit={submit}>
        <h2 id="group-dialog-title">{group ? t("pages.editGroup") : t("pages.newGroup")}</h2>
        <label className="modal-field">
          <span>{t("pages.name")}</span>
          <input autoFocus placeholder={t("pages.groupExample")} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {failed && <p className="error" role="alert">
          {failed === "delete" ? t("pages.deleteFailed") : group ? t("pages.saveFailed") : t("pages.createFailed")}
        </p>}
        <div className="modal-actions">
          {group && onDeleted && <button type="button" className="danger modal-delete" disabled={busy} onClick={() => void remove()}>{t("pages.deleteGroup")}</button>}
          <button type="button" onClick={onClose}>{t("ui.cancel")}</button>
          <button type="submit" className="primary" disabled={!name.trim() || busy}>{group ? t("ui.save") : t("pages.create")}</button>
        </div>
      </form>
    </div>
  );
}
