import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { deviceStorage } from "../ui/device-storage";
import { clampSideWidth, DEFAULT_SIDE_WIDTH, MAX_SIDE_WIDTH, MIN_SIDE_WIDTH, RIBBON_WIDTH, readSideWidth, saveSideWidth,
  showSideWidth } from "./side-width";
import { t } from "../i18n";

/**
 * The line at the right of a page's side column, dragged (or moved with ← →) to make the column wider or narrower;
 * a double click puts it back. Only on a wide screen beside the ribbon (styles.css); the width is kept on this device
 * for every page's side column.
 */
export function SideDivider({ label }: { label: string }) {
  const [width, setWidth] = useState(() => readSideWidth(deviceStorage()));
  const keep = (w: number) => {
    setWidth(w);
    showSideWidth(w);
    saveSideWidth(deviceStorage(), w);
  };
  const at = (x: number) => clampSideWidth(x - RIBBON_WIDTH, window.innerWidth);
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    document.documentElement.classList.add("side-resizing");
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    // while dragged only the variable changes; React draws nothing until it is let go
    if (e.currentTarget.hasPointerCapture(e.pointerId)) showSideWidth(at(e.clientX));
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    document.documentElement.classList.remove("side-resizing");
    keep(at(e.clientX));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowLeft" ? -16 : e.key === "ArrowRight" ? 16 : 0;
    if (!step) return;
    e.preventDefault();
    keep(clampSideWidth(width + step, window.innerWidth));
  };
  return (
    <div className="side-divider" role="separator" aria-orientation="vertical" aria-label={label}
      aria-valuenow={width} aria-valuemin={MIN_SIDE_WIDTH} aria-valuemax={MAX_SIDE_WIDTH} tabIndex={0} title={t("nav.sideWidthHint")}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}
      onDoubleClick={() => keep(DEFAULT_SIDE_WIDTH)} />
  );
}
