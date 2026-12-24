import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { HIGHLIGHT_COLORS, type HighlightColor } from "@think/shared";
import { HIGHLIGHT_COLOR_LABEL } from "./highlight-colors";
import { t } from "../i18n";

/** how close to the window's edges the menu may come */
const EDGE = 8;
/** from where the menu would go under the selection to above it: the selected line and a gap on each side */
const ABOVE = 40;

/**
 * The few things to do with words in a reader, under them: for selected text, the four colours (each draws a
 * highlight), 放進白板 or 放進文章 when the board or article beside the reader can take them, and 送到… (a dialog asks
 * where); for a highlight
 * drawn there, its colour among them, the same and 刪除. Pressing it keeps the selection.
 */
export function HighlightMenu({ at, color, onColor, onSend, put, onPut, onDelete, onClose }: {
  /** where under the words, in the window: the menu's middle */
  at: { top: number; left: number };
  /** a drawn highlight's colour; none for selected text */
  color?: HighlightColor;
  onColor(color: HighlightColor): void;
  /** 送到…: the dialog asks where */
  onSend(): void;
  /** what is open beside the reader that takes the words at once: 放進白板 or 放進文章; none: nothing there can */
  put?: "board" | "article";
  onPut?(): void;
  onDelete?(): void;
  /** Escape, a press away from it, or the page scrolling */
  onClose?(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // kept inside the window: a selection at its edge has its menu moved in
  const [shift, setShift] = useState(0);
  // below the selection, unless that is past the bottom of the window: then above it (a line and a gap higher)
  const [top, setTop] = useState(at.top);
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const width = box.width;
    const left = at.left - width / 2;
    const fits = Math.min(Math.max(left, EDGE), Math.max(window.innerWidth - EDGE - width, EDGE));
    // drawn at its left edge: centred under the selection, then moved in
    setShift(fits - at.left);
    const below = at.top + box.height <= window.innerHeight - EDGE;
    setTop(below ? at.top : Math.max(EDGE, at.top - box.height - ABOVE));
  }, [at.left, at.top]);

  // shown while words are still being selected (a drag that goes on past where the menu appeared): it lets the drag
  // through until the button is up, rather than catching the pointer and cutting the selection short
  const [passing, setPassing] = useState(false);
  useEffect(() => {
    const onMove = (e: PointerEvent) => setPassing((e.buttons & 1) === 1 && !ref.current?.contains(e.target as Node));
    const onUp = () => setPassing(false);
    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerup", onUp);
    return () => { document.removeEventListener("pointermove", onMove); document.removeEventListener("pointerup", onUp); };
  }, []);

  const close = useRef(onClose);
  close.current = onClose;
  const closes = !!onClose;
  useEffect(() => {
    if (!closes) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close.current?.(); };
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close.current?.(); };
    // it sits where the words were on the screen
    const onScroll = () => close.current?.();
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [closes]);

  return (
    <div ref={ref} className="hl-menu" role="toolbar" aria-label={color ? t("highlight.thisHighlight") : t("highlight.title")}
      style={{ top, left: at.left + shift, ...(passing ? { pointerEvents: "none" as const } : {}) }}
      // keeps the selection while it is pressed
      onMouseDown={(e) => e.preventDefault()}>
      {HIGHLIGHT_COLORS.map((c) => (
        <button key={c} type="button" className={`hl-menu-color hl-${c}`} aria-label={HIGHLIGHT_COLOR_LABEL[c]} title={HIGHLIGHT_COLOR_LABEL[c]}
          {...(color ? { "aria-pressed": c === color } : {})} onClick={() => onColor(c)} />
      ))}
      {put && onPut && (
        <button type="button" className="hl-menu-text" onClick={onPut}>{t(put === "board" ? "highlight.putOnBoard" : "highlight.putInArticle")}</button>
      )}
      <button type="button" className="hl-menu-text" onClick={onSend}>{t("highlight.sendTo")}</button>
      {onDelete && <button type="button" className="hl-menu-text danger" onClick={onDelete}>{t("ui.delete")}</button>}
    </div>
  );
}
