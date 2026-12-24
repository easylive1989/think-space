import { targetHref, type SearchTarget } from "../search/SearchResults";

/**
 * A board or another article beside what is read (an article, a book): whether it is open and what it shows, kept
 * for this tab (sessionStorage), so it stays as one article or book after another is read, and through a reload.
 * Opened again after it is closed, it shows what was last opened in it (readLastOpened), on this device.
 */
export interface PanelState {
  open: boolean;
  /** null (with no articleId): the list, to pick a board or an article */
  spaceId: string | null;
  /** an article shown in it (only read there), instead of a board */
  articleId?: string;
}

const KEY = "think.spacePanel";
const WIDTH_KEY = "think.spacePanelWidth";
const CLOSED: PanelState = { open: false, spaceId: null };

/** key: where it is kept (問 AI keeps its own, so the reading area's is not opened over its answers) */
export function readPanel(storage: Pick<Storage, "getItem"> | null, key = KEY): PanelState {
  try {
    const saved = JSON.parse(storage?.getItem(key) ?? "null") as Partial<PanelState> | null;
    if (saved?.open !== true) return CLOSED;
    if (typeof saved.articleId === "string" && saved.articleId) return { open: true, spaceId: null, articleId: saved.articleId };
    return { open: true, spaceId: typeof saved.spaceId === "string" ? saved.spaceId : null };
  } catch {
    return CLOSED;
  }
}

export function savePanel(storage: Pick<Storage, "setItem"> | null, state: PanelState, key = KEY): void {
  try {
    storage?.setItem(key, JSON.stringify(state.open ? state : CLOSED));
  } catch {
    // a private window: kept for this page only
  }
}

const LAST_KEY = "think.spacePanelLast";
/** an article kept as the last opened is written with this before its id (a board's id has none) */
const ARTICLE_PREFIX = "article:";

/** what is shown in the panel: a board, an article, or (spaceId null) the list */
export type PanelShown = { spaceId: string | null; articleId?: string };

/** what was last opened in the panel, on this device: the panel opens at it again (the list when nothing was) */
export function readLastOpened(storage: Pick<Storage, "getItem"> | null): PanelShown {
  try {
    const saved = storage?.getItem(LAST_KEY) || null;
    if (saved?.startsWith(ARTICLE_PREFIX)) {
      const articleId = saved.slice(ARTICLE_PREFIX.length);
      return articleId ? { spaceId: null, articleId } : { spaceId: null };
    }
    return { spaceId: saved };
  } catch {
    return { spaceId: null };
  }
}

export function saveLastOpened(storage: Pick<Storage, "setItem"> | null, shown: { spaceId: string } | { articleId: string }): void {
  try {
    storage?.setItem(LAST_KEY, "articleId" in shown ? ARTICLE_PREFIX + shown.articleId : shown.spaceId);
  } catch {
    // a private window
  }
}

/** the panel's width until it is dragged, in pixels */
export const DEFAULT_PANEL_WIDTH = 520;
/** what the panel never goes under, and what it leaves what is read */
const MIN_PANEL = 360;
const MIN_READING = 480;

/** the width kept on this device */
export function readPanelWidth(storage: Pick<Storage, "getItem"> | null): number {
  try {
    const saved = Number(storage?.getItem(WIDTH_KEY));
    return Number.isFinite(saved) && saved > 0 ? saved : DEFAULT_PANEL_WIDTH;
  } catch {
    return DEFAULT_PANEL_WIDTH;
  }
}

export function savePanelWidth(storage: Pick<Storage, "setItem"> | null, width: number): void {
  try {
    storage?.setItem(WIDTH_KEY, String(Math.round(width)));
  } catch {
    // a private window
  }
}

/** the width the panel is drawn at in a window this wide: what is read keeps 480px, the panel at least 360px */
export const clampPanelWidth = (width: number, windowWidth: number) =>
  Math.max(MIN_PANEL, Math.min(width, windowWidth - MIN_READING));

/**
 * Where something opened from the panel goes: a board of any kind (or a card, a node in one) into the panel; an
 * article, a book or a highlight beside it, where things are read; the search page is a page of its own.
 */
export function panelRoute(target: SearchTarget): { panel: { spaceId: string; elementId?: string } } | { page: string } {
  if ("spaceId" in target) return { panel: target.elementId ? { spaceId: target.spaceId, elementId: target.elementId } : { spaceId: target.spaceId } };
  return { page: targetHref(target) };
}

/**
 * Where something opened from an article in the panel goes: an article (not a place in it: the panel draws no
 * highlights) or a board into the panel, anything else (a book, a highlight, the search page) beside it.
 */
export function panelArticleRoute(target: SearchTarget): { panel: PanelShown & { elementId?: string } } | { page: string } {
  if ("articleId" in target && !target.at) return { panel: { spaceId: null, articleId: target.articleId } };
  if ("spaceId" in target) return { panel: target.elementId ? { spaceId: target.spaceId, elementId: target.elementId } : { spaceId: target.spaceId } };
  return { page: targetHref(target) };
}

