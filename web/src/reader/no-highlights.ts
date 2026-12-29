import type { DocHighlights } from "../highlights/use-doc-highlights";

/** those of what is only read (an inbox article, a PDF beside another article): none drawn, none made */
export const NO_HIGHLIGHTS: DocHighlights = {
  items: [], notice: null, dismiss() {}, say() {}, add() {}, recolor() {}, remove() {}, refresh() {},
  create: () => Promise.reject(new Error("no highlights here")),
};
