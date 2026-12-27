import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { t } from "../i18n";
import { useLeaving } from "../ui/leaving";

const iconProps = {
  width: 16, height: 16, viewBox: "0 0 20 20", fill: "none", stroke: "currentColor",
  strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true,
};
const DotsIcon = () => (
  <svg {...iconProps}>
    <circle cx="5" cy="10" r="1" fill="currentColor" /><circle cx="10" cy="10" r="1" fill="currentColor" /><circle cx="15" cy="10" r="1" fill="currentColor" />
  </svg>
);
const ChevronIcon = () => (
  <svg {...iconProps} width={12} height={12}>
    <path d="m5 7.5 5 5 5-5" />
  </svg>
);

/**
 * The space's name, top left of the canvas. The owner's is `group › name ⌄`, a menu (edit the space, copy its
 * link, show all of it). Without an edit (an article's embedded board, read only), the name and 顯示全部 alone.
 * In the panel beside what is read, whose bar names the board already, the menu is a ⋯ with no name.
 */
export function CanvasTitle({ spaceName, groupName, onEdit, onCopyLink, onShowAll, more = [], compact = false }: {
  spaceName: string;
  /** the group the space sits in; the owner's business, so a visitor never has one */
  groupName?: string;
  /** opens the edit dialog; given to the owner, whose title it turns into a menu */
  onEdit?: () => void;
  onCopyLink?: () => void;
  /** zooms out to the whole space */
  onShowAll?: () => void;
  /** the owner's menu's further items (a mind map's AI 生成 on a phone, which has no tools row) */
  more?: { label: string; run: () => void }[];
  /** the panel's: the name is on the panel's own bar, so here only the menu, as ⋯ */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuLeaves = useLeaving(menu);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const close = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", close, true);
    return () => window.removeEventListener("pointerdown", close, true);
  }, [open]);

  if (!onEdit) {
    return (
      <>
        {!compact && <strong className="space-name" data-grown="" title={spaceName}>{spaceName}</strong>}
        {onShowAll && <button onClick={onShowAll}>{t("canvas.showAll")}</button>}
      </>
    );
  }

  const items = [
    { label: t("canvas.editBoard"), run: onEdit },
    ...(onCopyLink ? [{ label: t("canvas.copyLink"), run: onCopyLink }] : []),
    ...(onShowAll ? [{ label: t("canvas.showAll"), run: onShowAll }] : []),
    ...more,
  ];
  // back on the title before running, so a dialog it opens hands focus back there when it closes
  const choose = (run: () => void) => { setOpen(false); button.current?.focus(); run(); };
  const onMenuKey = (e: KeyboardEvent) => {
    // Excalidraw listens to the whole document: arrows would move the selected elements (and their release, above,
    // rebinds arrows)
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); button.current?.focus(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const all = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    all[(at + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
  };

  const full = groupName ? `${groupName} › ${spaceName}` : spaceName;
  return (
    <>
      {/* focus leaving for anywhere else (Tab, a web page embedded on the canvas) closes the menu */}
      <div className="space-title" ref={wrap} onBlur={(e) => { if (!wrap.current?.contains(e.relatedTarget as Node | null)) setOpen(false); }}>
        {compact ? (
          <button ref={button} type="button" className="space-menu-button icon-only" aria-label={t("canvas.boardMenu")}
            title={t("canvas.boardMenu")} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <DotsIcon />
          </button>
        ) : (
          <button ref={button} className="space-menu-button" title={full} aria-haspopup="menu" aria-expanded={open}
            onClick={() => setOpen((o) => !o)}>
            {/* the › goes with the group when there is no room for it */}
            {groupName && <span className="space-group">{groupName}<span className="crumb" aria-hidden="true">›</span></span>}
            <span className="space-label"><strong className="space-name" data-grown="">{spaceName}</strong><ChevronIcon /></span>
          </button>
        )}
        {open && (
          <div className="space-menu" role="menu" aria-label={spaceName} ref={menuLeaves} onKeyDown={onMenuKey}
            onKeyUp={(e) => e.stopPropagation()}>
            {items.map((item) => (
              <button key={item.label} role="menuitem" tabIndex={-1} onClick={() => choose(item.run)}>{item.label}</button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
