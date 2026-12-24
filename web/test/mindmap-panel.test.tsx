import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { BoardPanel, PanelBoardControl } from "../src/space-panel/board-panel";
import { openPageSearch } from "../src/shell/search-event";
import { MindMapPage } from "../src/mindmap/MindMapPage";

vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: true, loading: false }) }));
vi.mock("../src/ai/use-agent", () => ({ useAgent: () => ({ recheck: async () => {}, undo: async () => {} }) }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return {
    ...mod,
    api: {
      ...mod.api,
      listGroups: async () => [],
      revision: async () => ({ revision: 1, cardRevision: 0 }),
      saveElements: async () => ({ conflicts: [], versions: {}, revision: 2 }),
    },
  };
});

const node = (id: string, text: string, parent: string | null, order: string) =>
  ({ id, kind: "node" as const, text, data: { type: "mind", parent, order }, version: 1, createdAt: 0, updatedAt: 0 });
const data = {
  space: { id: "mm1", name: "地圖", createdAt: 0, updatedAt: 0, kind: "mindmap" as const },
  elements: [node("c", "地圖", null, "a0"), node("n1", "第一點", "c", "a0"), node("n2", "第二點", "c", "a1")],
  revision: 1, cardRevision: 0, sharedCards: {},
} as unknown as Parameters<typeof MindMapPage>[0]["data"];

const panelOf = (focus?: string): BoardPanel & { control: { current: PanelBoardControl | null } } =>
  ({ go: vi.fn(), reload: vi.fn(), control: { current: null }, ...(focus ? { focus } : {}) });

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  window.history.replaceState(null, "", "/read/a1?focus=n2");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

describe("a mind map in the panel beside what is read", () => {
  it("has no ← and no sync light, and is drawn as a panel's", () => {
    const { container } = render(<MindMapPage data={data} panel={panelOf()} />);
    expect(screen.queryByRole("button", { name: "所有白板" })).toBeNull();
    expect(container.querySelector(".sync-light-wrap")).toBeNull();
    const page = container.querySelector<HTMLElement>(".canvas-page")!;
    expect(page.classList.contains("in-panel")).toBe(true);
    // what opens over the map starts under the title row and the tools, as tall as they are
    expect(page.style.getPropertyValue("--mind-head-bottom")).toMatch(/^\d+px$/);
  });

  it("starts at the panel's node, leaving the page's address alone", () => {
    const { container } = render(<MindMapPage data={data} panel={panelOf("n1")} />);
    expect(container.querySelector(".mind-node.selected")?.getAttribute("data-id")).toBe("n1");
    expect(window.location.search).toBe("?focus=n2");
  });

  it("leaves the ribbon's 搜尋 to the page beside it (a page of its own takes it)", () => {
    render(<MindMapPage data={data} panel={panelOf()} />);
    expect(openPageSearch()).toBe(false);
    cleanup();
    render(<MindMapPage data={data} />);
    expect(openPageSearch()).toBe(true);
  });

  it("tells the panel when it may be left, takes no highlights, and stops telling it once gone", async () => {
    const panel = panelOf();
    const { unmount } = render(<MindMapPage data={data} panel={panel} />);
    const control = panel.control.current!;
    expect(control.ready()).toBe(true);
    expect(control.placeHighlight).toBeUndefined();
    await expect(control.mayLeave()).resolves.toBe(true);
    unmount();
    expect(panel.control.current).toBeNull();
  });
});
