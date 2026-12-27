import { useEffect, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { isSpaceKind, type SpaceGroupRecord, type SpaceKind, type SpaceRecord } from "@think/shared";
import { api } from "../api/client";
import { t } from "../i18n";
import { spaceKindName } from "../i18n/names";
import { useModalFocus } from "../ui/modal-focus";
import { leaving } from "../ui/leaving";

type KindChoice = SpaceKind | "free";
const KIND_KEY = "think.newBoardKind";

const KINDS: { kind: KindChoice; hint: string; icon: ReactNode }[] = [
  {
    kind: "free", hint: t("pages.kindFreeHint"),
    icon: <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="3" y="4" width="14" height="10" rx="1.5" /><path d="M6 11l3-3 2 2 3-3" /></svg>,
  },
  {
    kind: "mindmap", hint: t("pages.kindMindHint"),
    icon: <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="7" y="8" width="6" height="4" rx="1.5" /><path d="M13 10c2 0 2-5 4-5M13 10c2 0 2 5 4 5M7 10c-2 0-2-5-4-5M7 10c-2 0-2 5-4 5" /></svg>,
  },
  {
    kind: "loops", hint: t("pages.kindLoopHint"),
    icon: <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M4.5 8a5.5 5.5 0 0 1 10.2-2.2M15.5 12a5.5 5.5 0 0 1-10.2 2.2" /><path d="M15 2.5v3.5h-3.5M5 17.5V14h3.5" /><path d="M8.5 10h3M10 8.5v3" /></svg>,
  },
];

/** the kind this device made last; storage may be unavailable, and then a free board */
function lastKind(): KindChoice {
  try {
    const saved = localStorage.getItem(KIND_KEY);
    return isSpaceKind(saved) ? saved : "free";
  } catch {
    return "free";
  }
}

function rememberKind(kind: KindChoice) {
  try {
    localStorage.setItem(KIND_KEY, kind);
  } catch {
    // a private window
  }
}

/**
 * A box over the board list for starting a new board: its kind (自由白板, 心智圖, 系統循環圖), name and whether visitors may see
 * it; opened from a group's section, the board goes into that group. The trial has every kind too (2026-12-19).
 */
export function NewSpaceDialog({ group, onClose, onCreated }: {
  group?: SpaceGroupRecord; onClose: () => void; onCreated: (space: SpaceRecord) => void;
}) {
  const modalRef = useModalFocus<HTMLFormElement>();
  const [kind, setKind] = useState<KindChoice>(() => lastKind());
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // focus goes back to what had it (the section's 新增 space book) when the box closes
    const before = document.activeElement as HTMLElement | null;
    return () => before?.focus?.();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      // new spaces start ungrouped; putting it in the group is a second step
      let space = kind === "free" ? await api.createSpace(name.trim()) : await api.createSpace(name.trim(), kind);
      rememberKind(kind);
      if (group) space = await api.updateSpace(space.id, { groupId: group.id });
      onCreated(space);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };

  return (
    <div ref={leaving} className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form ref={modalRef} className="modal" role="dialog" aria-modal="true" aria-labelledby="new-space-title" onKeyDown={onKeyDown} onSubmit={submit}>
        <h2 id="new-space-title">{group ? t("pages.newBoardIn", { name: group.name }) : t("panel.newBoard")}</h2>
        <fieldset className="kind-choice">
          <legend>{t("pages.boardKindLegend")}</legend>
          {KINDS.map((k) => (
            <label key={k.kind}>
              <input type="radio" name="kind" className="visually-hidden" checked={kind === k.kind} onChange={() => setKind(k.kind)} />
              <strong>{k.icon}{spaceKindName(k.kind)}</strong>
              <small>{k.hint}</small>
            </label>
          ))}
        </fieldset>
        <label className="modal-field">
          <span>{t("pages.name")}</span>
          <input autoFocus placeholder={t("pages.boardNameExample")} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {failed && <p className="error" role="alert">{t("pages.createFailed")}</p>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>{t("ui.cancel")}</button>
          <button type="submit" className="primary" disabled={!name.trim() || busy}>{t("pages.create")}</button>
        </div>
      </form>
    </div>
  );
}
