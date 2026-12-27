import { isQuotaFull, QUOTA_FULL } from "../api/quota";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { SpaceGroupRecord, SpaceRecord } from "@think/shared";
import { api } from "../api/client";
import { coverUrl } from "./book-cover";
import { BoardArt } from "./BoardArt";
import { compareNames } from "../i18n/format";
import { t } from "../i18n";
import { useModalFocus } from "../ui/modal-focus";
import { confirmFirst } from "../ui/confirm";
import { leaving } from "../ui/leaving";

/** what the cover will be on save: unchanged, a newly chosen image, or none (back to the coloured cover) */
type CoverChoice = { kind: "keep" } | { kind: "new"; file: File; preview: string } | { kind: "none" };


export type SpacePatch = Parameters<typeof api.updateSpace>[1];

/** a box over the bookshelf or the canvas for changing a space's name, its cover and its group */
export function EditSpaceDialog({ space, groups = [], onClose, onSaved, onDeleted, save = (patch) => api.updateSpace(space.id, patch) }: {
  space: SpaceRecord; groups?: SpaceGroupRecord[]; onClose: () => void; onSaved: (space: SpaceRecord) => void;
  /** offers 刪除 space when given */
  onDeleted?: () => void;
  /** writes the change; the canvas tells its revision watch around it */
  save?: (patch: SpacePatch) => Promise<SpaceRecord>;
}) {
  const modalRef = useModalFocus<HTMLFormElement>();
  const [name, setName] = useState(space.name);
  const [groupId, setGroupId] = useState(space.groupId ?? "");
  const [cover, setCover] = useState<CoverChoice>({ kind: "keep" });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<"save" | "delete" | "full" | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // taken while rendering: by the time an effect runs, the name field has taken focus
  const [before] = useState(() => document.activeElement as HTMLElement | null);

  // focus goes back to what had it (the 編輯 button, the canvas title) when the box closes
  useEffect(() => () => before?.focus?.(), [before]);
  useEffect(() => () => { if (cover.kind === "new") URL.revokeObjectURL(cover.preview); }, [cover]);

  const previewSrc = cover.kind === "new" ? cover.preview
    : cover.kind === "keep" && space.coverFileId ? coverUrl(space.coverFileId) : null;

  function choose(file: File | undefined) {
    if (file) setCover({ kind: "new", file, preview: URL.createObjectURL(file) });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setFailed(null);
    try {
      // only what was changed here: what another tab changed meanwhile stays as it is
      const patch: SpacePatch = {};
      if (name.trim() !== space.name) patch.name = name.trim();
      if (groupId !== (space.groupId ?? "")) patch.groupId = groupId || null;
      // the image is uploaded only now, so a cancelled dialog leaves no stray file behind
      if (cover.kind === "new") patch.coverFileId = (await api.uploadImage(cover.file)).id;
      else if (cover.kind === "none") patch.coverFileId = null;
      onSaved(Object.keys(patch).length ? await save(patch) : space);
    } catch (err) {
      setFailed(isQuotaFull(err) ? "full" : "save");
      setBusy(false);
    }
  }

  async function remove() {
    if (busy || !onDeleted) return;
    if (!(await confirmFirst(t("pages.deleteBoardConfirm", { name: space.name }), t("ui.delete")))) return;
    setBusy(true);
    setFailed(null);
    try {
      await api.deleteSpace(space.id);
      onDeleted();
    } catch {
      setFailed("delete");
      setBusy(false);
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    // over the canvas, Excalidraw listens to the whole document: Delete on a radio button would remove the selected cards
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };

  const shownName = name.trim() || space.name;
  return (
    <div ref={leaving} className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form ref={modalRef} className="modal edit-space-dialog" role="dialog" aria-modal="true" aria-labelledby="edit-space-title" onKeyDown={onKeyDown} onKeyUp={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="edit-space-head">
          <h2 id="edit-space-title">{t("pages.editBoard")}</h2>
          <button type="button" className="icon-button" aria-label={t("ui.close")} title={t("ui.close")} onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        {/* the space as the 白板 list shows it, changing as the name and cover change */}
        <fieldset className="space-preview">
          <legend className="visually-hidden">{t("pages.cover")}</legend>
          <div className="board-tile">
            <div className="board-thumb">
              {previewSrc
                ? <img className="cover-image" src={previewSrc} alt={t("pages.coverPreview")} />
                : <BoardArt id={space.id} kind={space.kind} />}
              <div className="space-preview-actions">
                <input ref={fileInput} type="file" accept="image/*" className="visually-hidden" aria-label={t("pages.pickCover")} tabIndex={-1}
                  onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
                <button type="button" className="sm" onClick={() => fileInput.current?.click()}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-9 9" /></svg>
                  {previewSrc ? t("pages.changeImage") : t("pages.pickImage")}
                </button>
                {previewSrc && <button type="button" className="sm" onClick={() => setCover({ kind: "none" })}>{t("pages.removeCover")}</button>}
              </div>
            </div>
            <span className="board-name">{shownName}</span>
          </div>
          <small>{t("pages.thumbHint")}</small>
        </fieldset>
        <label className="modal-field">
          <span>{t("pages.name")}</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {groups.length > 0 && (
          <label className="modal-field">
            <span>{t("reader.group")}</span>
            <select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              <option value="">{t("pages.none")}</option>
              {[...groups].sort((a, b) => compareNames(a.name, b.name)).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </label>
        )}
        {failed && <p className="error" role="alert">{failed === "delete" ? t("pages.deleteFailed") : failed === "full" ? QUOTA_FULL : t("pages.saveFailed")}</p>}
        <div className="modal-actions edit-space-actions">
          {onDeleted && <button type="button" className="danger modal-delete" disabled={busy} onClick={() => void remove()}>{t("pages.deleteBoard")}</button>}
          <button type="button" onClick={onClose}>{t("ui.cancel")}</button>
          <button type="submit" className="primary" disabled={!name.trim() || busy}>{busy ? t("pages.saving") : t("ui.save")}</button>
        </div>
      </form>
    </div>
  );
}
