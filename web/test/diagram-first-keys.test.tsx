import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { MindMapPage as Page } from "../src/mindmap/MindMapPage";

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

const board = (kind: "mindmap" | "loopdiagram", data: object) => ({
  space: { id: kind, name: "圖", createdAt: 0, updatedAt: 0, kind },
  elements: [{ id: "n1", kind: "node", text: "原本的字", data, version: 1, createdAt: 0, updatedAt: 0 }],
  revision: 1, cardRevision: 0, sharedCards: {},
}) as unknown as Parameters<typeof Page>[0]["data"];

beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetModules(); window.history.replaceState(null, "", "/"); });

// (the diagrams share the editor's code: the modules are read anew for each, so its first edit is before it has come)
describe("keys typed before the editor's code has come", () => {
  it.each([
    ["a mind map", ".mind-viewport", ".mind-words", async () => { const { MindMapPage } = await import("../src/mindmap/MindMapPage"); return <MindMapPage data={board("mindmap", { type: "mind", parent: null, order: "a0" })} />; }],
    ["a loop diagram", ".loop-viewport", ".loop-text", async () => { const { LoopDiagramPage } = await import("../src/loopdiagram/LoopDiagramPage"); return <LoopDiagramPage data={board("loopdiagram", { type: "loop", order: "a0" })} />; }],
  ])("are all kept, in %s", async (_, viewport, words, page) => {
    window.history.replaceState(null, "", "/?focus=n1");
    const { container } = render(await page());
    const at = container.querySelector(viewport)!;
    for (const key of ["g", "d", " ", "x"]) fireEvent.keyDown(at, { key });
    expect(container.querySelector(`[data-id="n1"] ${words}`)?.textContent).toBe("gd x");
    await waitFor(() => expect(container.querySelector('[data-id="n1"] .ProseMirror')?.textContent).toBe("gd x"));
  });
});
