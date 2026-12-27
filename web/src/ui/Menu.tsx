import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { t } from "../i18n";
import { useLeaving } from "./leaving";

/** `icon` goes before the label; `divided` starts a group of its own (a line above it), as a danger item after others does */
export type MenuItem = {
  label: string; icon?: ReactNode; divided?: boolean; danger?: boolean;
  /** a few gray words after the label: what kind of thing it is (read out after the label, in brackets) */
  hint?: string;
  /** a mark after the label (the trial's 「正式版」 on what only the site has), read out after it, in brackets */
  badge?: string;
  run(): void;
};

/**
 * A button that opens a list of actions. Opening focuses the first; the arrows move between them; picking one,
 * Escape, Tab or a press elsewhere closes it, and focus goes back to the button (where a dialog an action opens
 * hands it back).
 */
export function Menu({ label, className, children, items, floating, disabled, buttonClassName }: {
  /** the button's and the list's name, for when the button's face is only an icon */
  label: string;
  className?: string;
  /** the button's face */
  children: ReactNode;
  items: MenuItem[];
  /**
   * the list floats over the page by the button (below it, or above it when the window has no room below), not in
   * the box the button is in: for a button in a list that scrolls, which would cut the list off and scroll to it
   */
  floating?: boolean;
  disabled?: boolean;
  /** the button's own class, besides menu-button */
  buttonClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listLeaves = useLeaving(list);
  const close = () => { setOpen(false); button.current?.focus(); };

  // placed before it is drawn, by the button as it is on the screen now
  const place = () => {
    const el = list.current;
    if (!el || !button.current) return;
    const at = button.current.getBoundingClientRect();
    // measured as it will be drawn (fixed, at the window's corner): inside its wrapper, or where it was last time, it is
    // squeezed narrower and taller than it is
    Object.assign(el.style, { position: "fixed", top: "0px", left: "0px", right: "auto", bottom: "auto", maxHeight: "" });
    const [width, height] = [el.offsetWidth, el.offsetHeight];
    // below the button, or above it when it fits only there; when it fits in neither (a phone on its side), on the
    // side with more room, as tall as that room, and it scrolls
    const below = at.bottom + 2;
    const roomBelow = window.innerHeight - 8 - below;
    const roomAbove = at.top - 2 - 8;
    const up = height > roomBelow && (height <= roomAbove || roomAbove > roomBelow);
    const room = up ? roomAbove : roomBelow;
    const shown = Math.min(height, room);
    const top = up ? at.top - 2 - shown : below;
    const left = Math.max(8, Math.min(at.right - width, window.innerWidth - 8 - width));
    Object.assign(el.style, { position: "fixed", top: `${top}px`, left: `${left}px`, right: "auto", bottom: "auto", maxHeight: height > room ? `${room}px` : "" });
  };
  useLayoutEffect(() => {
    if (open && floating) place();
  }, [open, floating]);

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(floating ? { preventScroll: true } : undefined);
    const away = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    // floating, it would stay where it is while what the button is in scrolls away under it
    // (a page that settles, or scroll anchoring, scrolls it a little: the menu follows the button, and closes only when
    // the button has gone from the screen)
    const scrolled = (e: Event) => {
      if (e.target instanceof Node && list.current?.contains(e.target)) return;
      const at = button.current?.getBoundingClientRect();
      if (!at || at.bottom < 0 || at.top > window.innerHeight || (at.width === 0 && at.height === 0)) return setOpen(false);
      place();
    };
    if (floating) {
      window.addEventListener("scroll", scrolled, true);
      window.addEventListener("resize", scrolled);
    }
    // wherever the focus is: a click does not focus a button in Safari
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    };
    window.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", scrolled);
    };
  }, [open, floating]);

  const onListKey = (e: KeyboardEvent) => {
    if (e.key === "Tab") return setOpen(false);
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const all = [...(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Home") return all[0]?.focus();
    if (e.key === "End") return all[all.length - 1]?.focus();
    all[(at + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
  };

  return (
    // a press inside (between the items, too) is the menu's, not the row's or page's under it; so are keys while it
    // is open (Excalidraw listens for key releases on the whole document), not while only its button has the focus
    <div className={className ? `menu ${className}` : "menu"} ref={wrap} onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (!open) return;
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); close(); }
      }}
      onKeyUp={(e) => { if (open) e.stopPropagation(); }}>
      <button ref={button} type="button" className={buttonClassName ? `menu-button ${buttonClassName}` : "menu-button"} aria-label={label}
        aria-haspopup="menu" aria-expanded={open} disabled={disabled}
        onClick={() => setOpen((o) => !o)}>{children}</button>
      {open && (
        <div className={floating ? "menu-list floating" : "menu-list"} role="menu" aria-label={label} ref={listLeaves} onKeyDown={onListKey}>
          {items.map((item, i) => (
            // two items may say the same (two boards of one name)
            <button key={`${i}:${item.label}`} type="button" role="menuitem" tabIndex={-1}
              aria-label={item.hint || item.badge ? t("ui.withHint", { label: item.label, hint: (item.hint ?? item.badge)! }) : undefined}
              className={[item.danger && "danger", (item.divided || (item.danger && i > 0 && !items[i - 1]!.danger)) && "divided"].filter(Boolean).join(" ") || undefined}
              onClick={() => { close(); item.run(); }}>{item.icon}{item.label}{item.hint && <span className="kind-hint">{item.hint}</span>}{item.badge && <span className="badge">{item.badge}</span>}</button>
          ))}
        </div>
      )}
    </div>
  );
}
