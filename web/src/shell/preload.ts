import type { SpaceKind } from "@think/shared";
import { loadFreeBoard, loadLoopDiagram, loadMindMap } from "../pages/board-load";

/** after the page has been drawn, before the first page is downloaded ahead: opening a page is never slowed by it */
const START_MS = 1500;

/** the browser says to spare the network (省流量模式) */
const sparing = () => !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData;

const whenIdle = (run: () => void) => {
  if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 5000 });
  else setTimeout(run, 300);
};

/**
 * Downloads the site's other pages one after another while the browser is idle (docs/adr/0113-pages-keep-what-they-had.md),
 * so that going to one draws it at once. The caller leaves out what is big and may never be opened (the boards'
 * editors, the e-book readers, 問 AI). Returns how to stop.
 */
export function preloadWhenIdle(pages: readonly { preload(): Promise<void> }[]): () => void {
  if (sparing()) return () => {};
  let stopped = false;
  const next = (i: number) => {
    const page = pages[i];
    if (stopped || !page) return;
    whenIdle(() => { if (!stopped) void page.preload().then(() => next(i + 1)); });
  };
  const timer = setTimeout(() => next(0), START_MS);
  return () => { stopped = true; clearTimeout(timer); };
}

/** a board about to be opened (pointed at, or pressed): its editor is on its way before the click */
export function preloadBoard(kind: SpaceKind | undefined): void {
  if (sparing()) return;
  void (kind === "mindmap" ? loadMindMap() : kind === "loops" ? loadLoopDiagram() : loadFreeBoard()).catch(() => {});
}
