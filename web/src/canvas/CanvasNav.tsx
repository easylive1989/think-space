import type { KeyboardEvent } from "react";
import { iconProps } from "./icon-props";
import { t } from "../i18n";

const SearchIcon = () => (
  <svg {...iconProps}>
    <circle cx="9" cy="9" r="5.5" />
    <path d="m13 13 4 4" />
  </svg>
);

/** an i in a circle: how the selected card, or the space, connects to the rest */
const InfoIcon = () => (
  <svg {...iconProps}>
    <circle cx="10" cy="10" r="7" />
    <path d="M10 9v4.5M10 6.5v.01" />
  </svg>
);

const CANVAS_KEYS = new Set([" ", "Enter", "Backspace", "Delete"]);
/** for buttons inside Excalidraw, which takes these keys for the canvas: Space would not press the button, Delete
 * would remove the selected elements. Escape goes on, to stop drawing a card. */
export const keepCanvasKeys = (e: KeyboardEvent) => { if (CANVAS_KEYS.has(e.key)) e.stopPropagation(); };

/** search and 資訊; on wide screens while editing they live in Excalidraw's top-right slot, left of its library */
export function CanvasNav(props: { onSearch?: () => void; onToggleInfo?: () => void }) {
  if (!props.onSearch && !props.onToggleInfo) return null;
  return (
    <div className="canvas-nav" onKeyDown={keepCanvasKeys}>
      {props.onSearch && <button className="icon-button" aria-label={t("canvas.search")} title={t("canvas.search")} onClick={props.onSearch}><SearchIcon /></button>}
      {props.onToggleInfo && <button className="icon-button" aria-label={t("canvas.info")} title={t("canvas.info")} onClick={props.onToggleInfo}><InfoIcon /></button>}
    </div>
  );
}

