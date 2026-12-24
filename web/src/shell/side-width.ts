/**
 * The width of a page's side column beside the ribbon (the reading area's tree, the inbox's subscriptions, the home's
 * groups), dragged at its edge on a wide screen. One width for every page, kept on this device; it is the CSS variable
 * --side-width on the document, which styles.css uses only where the column stays beside the page.
 */
export const SIDE_WIDTH_KEY = "think.sideWidth";
export const DEFAULT_SIDE_WIDTH = 240;
export const MIN_SIDE_WIDTH = 180;
export const MAX_SIDE_WIDTH = 480;
/** the ribbon's width, where the column starts */
export const RIBBON_WIDTH = 64;
/** what the column always leaves the page beside it (styles.css's calc(100vw - 624px) with the ribbon) */
const MIN_PAGE = 560;

/** the width the column is drawn at in a window this wide */
export const clampSideWidth = (width: number, windowWidth: number) =>
  Math.round(Math.max(MIN_SIDE_WIDTH, Math.min(width, MAX_SIDE_WIDTH, windowWidth - RIBBON_WIDTH - MIN_PAGE)));

export function readSideWidth(storage: Pick<Storage, "getItem"> | null): number {
  try {
    const saved = Number(storage?.getItem(SIDE_WIDTH_KEY) ?? NaN);
    return Number.isFinite(saved) && saved > 0 ? Math.max(MIN_SIDE_WIDTH, Math.min(saved, MAX_SIDE_WIDTH)) : DEFAULT_SIDE_WIDTH;
  } catch {
    return DEFAULT_SIDE_WIDTH;
  }
}

export function saveSideWidth(storage: Pick<Storage, "setItem" | "removeItem"> | null, width: number): void {
  try {
    if (width === DEFAULT_SIDE_WIDTH) storage?.removeItem(SIDE_WIDTH_KEY);
    else storage?.setItem(SIDE_WIDTH_KEY, String(Math.round(width)));
  } catch {
    // a private window: kept for this page only
  }
}

/** draws every side column at this width (none while dragged is drawn again but the columns) */
export function showSideWidth(width: number): void {
  document.documentElement.style.setProperty("--side-width", `${width}px`);
}
