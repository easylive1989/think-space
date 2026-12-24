import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { deviceStorage } from "../ui/device-storage";
import { clampEdgeWidth, MIN_BESIDE, readEdgeWidth, saveEdgeWidth, showEdgeWidth, type EdgeColumn } from "./edge-width";
import { t } from "../i18n";

/**
 * The line at the left of a column at the right of the page, dragged (or moved with ← →) to make the column wider or
 * narrower; a double click puts it back. The page beside it (`beside`) always keeps 480px. Only on a wide screen
 * (styles.css); the width is kept on this device.
 */
export function EdgeDivider({ column, label, className, beside }: {
  column: EdgeColumn;
  label: string;
  className: string;
  /** the page beside it, which keeps 480px */
  beside: () => Element | null;
}) {
  const [width, setWidth] = useState(() => readEdgeWidth(column, deviceStorage()));
  const drag = useRef<{ x: number; from: number; most: number } | null>(null);
  /** the widest it can be now: what the page beside it has over 480px */
  const most = () => {
    const page = beside()?.getBoundingClientRect().width;
    return page === undefined ? Infinity : width + page - MIN_BESIDE;
  };
  const keep = (w: number) => {
    setWidth(w);
    showEdgeWidth(column, w);
    saveEdgeWidth(column, deviceStorage(), w);
  };
  const at = (x: number) => (drag.current ? clampEdgeWidth(column, drag.current.from + drag.current.x - x, drag.current.most) : width);
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    drag.current = { x: e.clientX, from: width, most: most() };
    e.currentTarget.setPointerCapture(e.pointerId);
    document.documentElement.classList.add("side-resizing");
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    // while dragged only the variable changes; React draws nothing until it is let go
    if (e.currentTarget.hasPointerCapture(e.pointerId)) showEdgeWidth(column, at(e.clientX));
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    document.documentElement.classList.remove("side-resizing");
    keep(at(e.clientX));
    drag.current = null;
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowLeft" ? 16 : e.key === "ArrowRight" ? -16 : 0;
    if (!step) return;
    e.preventDefault();
    keep(clampEdgeWidth(column, width + step, most()));
  };
  return (
    <div className={`edge-divider ${className}`} role="separator" aria-orientation="vertical" aria-label={label}
      aria-valuenow={width} aria-valuemin={column.min} aria-valuemax={column.max} tabIndex={0} title={t("nav.sideWidthHint")}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}
      onDoubleClick={() => keep(column.initial)} />
  );
}
