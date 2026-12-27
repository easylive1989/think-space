import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { FOLDER_COLORS, FOLDER_ICONS, type FolderColor, type FolderIconName } from "@think/shared";
import { FolderLook } from "./icons";
import { t } from "../i18n";
import { useModalFocus } from "../ui/modal-focus";
import { leaving } from "../ui/leaving";

const FOLDER_COLOR_LABEL: Record<FolderColor, string> = {
  red: t("reader.colorRed"), orange: t("reader.colorOrange"), yellow: t("reader.colorYellow"), green: t("reader.colorGreen"), blue: t("reader.colorBlue"), purple: t("reader.colorPurple"), pink: t("reader.colorPink"),
};

const FOLDER_ICON_LABEL: Record<FolderIconName, string> = {
  book: t("reader.iconBook"), note: t("reader.iconNote"), code: t("reader.iconCode"), bulb: t("reader.iconBulb"), star: t("reader.iconStar"), flag: t("reader.iconFlag"), tag: t("reader.iconTag"), globe: t("reader.iconGlobe"),
  music: t("reader.iconMusic"), video: t("reader.iconVideo"), image: t("reader.iconImage"), briefcase: t("reader.iconWork"), cap: t("reader.iconLearn"), heart: t("reader.iconHeart"), archive: t("reader.iconArchive"),
};

/** what was picked: a colour (null: none) or an icon (null: the usual folder) */
export type FolderLookPick = { color: FolderColor | null } | { icon: FolderIconName | null };

/** one row of choices: a radio group, one Tab stop (the one chosen), the arrows moving between them */
function Choices<T extends string>(props: {
  label: string; values: (T | null)[]; value: T | null; first: boolean; nameOf(v: T | null): string;
  className: string; face(v: T | null): ReactNode; data?(v: T | null): Record<string, string | undefined>; onPick(v: T | null): void;
}) {
  const onArrow = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const at = all.indexOf(document.activeElement as HTMLElement);
    all[(at + step + all.length) % all.length]?.focus();
  };
  return (
    <div className={props.className} role="radiogroup" aria-label={props.label} onKeyDown={onArrow}>
      {props.values.map((v) => {
        const checked = props.value === v;
        return (
          <button key={v ?? "none"} type="button" role="radio" aria-checked={checked} aria-label={props.nameOf(v)} title={props.nameOf(v)}
            autoFocus={props.first && checked} tabIndex={checked ? 0 : -1} className="folder-choice" {...props.data?.(v)}
            onClick={() => props.onPick(v)}>{props.face(v)}</button>
        );
      })}
    </div>
  );
}

/**
 * A folder's look: its colour (無 for the usual grey) and its icon (資料夾 for the usual one). Each pick is saved as it
 * is made and the dialog stays, for the other; 完成, Escape or a press outside closes it.
 */
export function FolderLookDialog(props: {
  name: string;
  color?: FolderColor;
  icon?: FolderIconName;
  onPick(pick: FolderLookPick): void;
  onClose(): void;
}) {
  const modalRef = useModalFocus<HTMLDivElement>();
  // what had the focus before this took it, to hand it back
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => () => opener?.focus?.(), [opener]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); props.onClose(); }
  };
  const color = props.color ?? null;

  return (
    <div ref={leaving} className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}
      onClick={(e) => e.stopPropagation()}>
      <div ref={modalRef} className="modal folder-look-dialog" role="dialog" aria-modal="true" aria-labelledby="folder-look-title" onKeyDown={onKeyDown}>
        <h2 id="folder-look-title">{t("reader.folderLook")}</h2>
        <p className="modal-note">{t("reader.quoted", { name: props.name })}</p>
        <h3 className="folder-look-heading">{t("reader.color")}</h3>
        <Choices<FolderColor> label={t("reader.color")} className="folder-colors" values={[null, ...FOLDER_COLORS]} value={color} first
          nameOf={(c) => (c ? FOLDER_COLOR_LABEL[c] : t("reader.noColor"))} face={() => null}
          data={(c) => ({ "data-color": c ?? undefined })} onPick={(c) => props.onPick({ color: c })} />
        <h3 className="folder-look-heading">{t("reader.icon")}</h3>
        <Choices<FolderIconName> label={t("reader.icon")} className="folder-icons" values={[null, ...FOLDER_ICONS]} value={props.icon ?? null} first={false}
          nameOf={(i) => (i ? FOLDER_ICON_LABEL[i] : t("reader.folder"))} face={(i) => <FolderLook icon={i ?? undefined} size={20} />}
          data={() => ({ "data-color": color ?? undefined })} onPick={(i) => props.onPick({ icon: i })} />
        <div className="modal-actions">
          <button type="button" className="primary" onClick={props.onClose}>{t("reader.done")}</button>
        </div>
      </div>
    </div>
  );
}
