/*
 * How Excalidraw's own shapes, lines, arrows and text look when they are new (docs/adr/0078-board-shape-style.md):
 * straight lines (not hand-drawn), a stroke of 2, solid, round corners, Nunito (Chinese in the system's sans-serif,
 * like the site's own words) and straight arrows. Only new elements: what a space already has keeps its look, and
 * every setting can still be changed in Excalidraw's own panel.
 */

/** Excalidraw 0.18's Nunito, its 「一般」 font; it has no Chinese, so Chinese falls to the system's sans-serif */
export const SHAPE_FONT_FAMILY = 6;

/** what Excalidraw draws a new element with when it is drawn on the canvas, as its appState's currentItem* */
export const NEW_SHAPE_APP_STATE = {
  currentItemRoughness: 0,
  currentItemStrokeWidth: 2,
  currentItemStrokeStyle: "solid",
  currentItemFillStyle: "solid",
  currentItemRoundness: "round",
  currentItemFontFamily: SHAPE_FONT_FAMILY,
  currentItemArrowType: "sharp",
} as const;
