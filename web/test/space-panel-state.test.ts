import { describe, it, expect } from "vitest";
import {
  DEFAULT_PANEL_WIDTH, clampPanelWidth, panelArticleRoute, panelRoute, readLastOpened, readPanel, readPanelWidth, saveLastOpened, savePanel, savePanelWidth,
} from "../src/space-panel/panel-state";
import { noteBoardKind } from "../src/pages/board-kinds";

const store = (initial: Record<string, string> = {}) => {
  const items = new Map(Object.entries(initial));
  return { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), items };
};
const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };

describe("readPanel / savePanel", () => {
  it("starts closed", () => {
    expect(readPanel(store())).toEqual({ open: false, spaceId: null });
  });

  it("keeps whether it is open and its space, for this tab", () => {
    const s = store();
    savePanel(s, { open: true, spaceId: null, articleId: "a1" });
    expect(readPanel(s)).toEqual({ open: true, spaceId: null, articleId: "a1" });
    savePanel(s, { open: true, spaceId: null });
    expect(readPanel(s)).toEqual({ open: true, spaceId: null });
    savePanel(s, { open: true, spaceId: "sp1" });
    expect(readPanel(s)).toEqual({ open: true, spaceId: "sp1" });
  });

  it("forgets its space once closed: opened again, it starts at the list", () => {
    const s = store();
    savePanel(s, { open: true, spaceId: "sp1" });
    savePanel(s, { open: false, spaceId: "sp1" });
    expect(readPanel(s)).toEqual({ open: false, spaceId: null });
  });

  it("forgets what it cannot use, and does without storage", () => {
    expect(readPanel(store({ "think.spacePanel": "{oops" }))).toEqual({ open: false, spaceId: null });
    expect(readPanel(store({ "think.spacePanel": JSON.stringify({ open: "yes", spaceId: 3 }) }))).toEqual({ open: false, spaceId: null });
    expect(readPanel(store({ "think.spacePanel": JSON.stringify({ open: true, spaceId: 3 }) }))).toEqual({ open: true, spaceId: null });
    expect(readPanel(broken)).toEqual({ open: false, spaceId: null });
    expect(readPanel(null)).toEqual({ open: false, spaceId: null });
    expect(() => savePanel(broken, { open: true, spaceId: "x" })).not.toThrow();
  });
});

describe("readLastOpened / saveLastOpened", () => {
  it("keeps the board or article last opened in the panel on this device", () => {
    const s = store();
    expect(readLastOpened(s)).toEqual({ spaceId: null });
    saveLastOpened(s, { spaceId: "sp1" });
    expect(readLastOpened(s)).toEqual({ spaceId: "sp1" });
    saveLastOpened(s, { articleId: "a1" });
    expect(readLastOpened(s)).toEqual({ spaceId: null, articleId: "a1" });
    expect(readLastOpened(store({ "think.spacePanelLast": "article:" }))).toEqual({ spaceId: null });
    expect(readLastOpened(broken)).toEqual({ spaceId: null });
    expect(readLastOpened(null)).toEqual({ spaceId: null });
    expect(() => saveLastOpened(broken, { spaceId: "sp1" })).not.toThrow();
  });
});

describe("panelArticleRoute", () => {
  it("opens an article or a board in the panel, a place in an article, a book or a search beside it", () => {
    expect(panelArticleRoute({ articleId: "a1" })).toEqual({ panel: { spaceId: null, articleId: "a1" } });
    expect(panelArticleRoute({ spaceId: "sp1", elementId: "e1" })).toEqual({ panel: { spaceId: "sp1", elementId: "e1" } });
    expect(panelArticleRoute({ articleId: "a1", at: "h1" })).toEqual({ page: "/read/a1?at=h1" });
    expect(panelArticleRoute({ bookId: "b1" })).toEqual({ page: "/books/b1" });
    expect(panelArticleRoute({ query: "x" })).toEqual({ page: "/search?q=x" });
  });
});

describe("panel width", () => {
  it("is 520px until changed, and kept on this device", () => {
    const s = store();
    expect(readPanelWidth(s)).toBe(DEFAULT_PANEL_WIDTH);
    savePanelWidth(s, 640);
    expect(readPanelWidth(s)).toBe(640);
    expect(readPanelWidth(store({ "think.spacePanelWidth": "wide" }))).toBe(DEFAULT_PANEL_WIDTH);
    expect(readPanelWidth(broken)).toBe(DEFAULT_PANEL_WIDTH);
    expect(() => savePanelWidth(broken, 600)).not.toThrow();
  });

  it("leaves the reading at least 480px, and is never under 360px", () => {
    expect(clampPanelWidth(520, 1440)).toBe(520);
    expect(clampPanelWidth(1200, 1440)).toBe(960);
    expect(clampPanelWidth(100, 1440)).toBe(360);
    // a window too narrow for both: the panel keeps its least
    expect(clampPanelWidth(520, 700)).toBe(360);
  });
});

describe("panelRoute", () => {
  it("opens a space, or a card in one, in the panel", () => {
    expect(panelRoute({ spaceId: "sp2" })).toEqual({ panel: { spaceId: "sp2" } });
    expect(panelRoute({ spaceId: "sp2", elementId: "el1" })).toEqual({ panel: { spaceId: "sp2", elementId: "el1" } });
  });

  it("opens an article, a book or a highlight beside it, where it is read", () => {
    expect(panelRoute({ articleId: "a1", at: "h1" })).toEqual({ page: "/read/a1?at=h1" });
    expect(panelRoute({ bookId: "b1" })).toEqual({ page: "/books/b1" });
  });

  it("opens a mind map, or a node on one, in the panel too", () => {
    noteBoardKind("mm1", "mindmap");
    expect(panelRoute({ spaceId: "mm1" })).toEqual({ panel: { spaceId: "mm1" } });
    expect(panelRoute({ spaceId: "mm1", elementId: "n1" })).toEqual({ panel: { spaceId: "mm1", elementId: "n1" } });
  });

  it("goes to the search page for more results", () => {
    expect(panelRoute({ query: "習慣" })).toEqual({ page: "/search?q=%E7%BF%92%E6%85%A3" });
  });
});

