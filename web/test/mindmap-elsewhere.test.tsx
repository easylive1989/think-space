import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MindMapPage } from "../src/mindmap/MindMapPage";

const s = vi.hoisted(() => ({ els: [] as any[], rev: 1 }));
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: true, loading: false }) }));
vi.mock("../src/ai/use-agent", () => ({ useAgent: () => ({ recheck: async () => {}, undo: async () => {} }) }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<any>();
  return { ...mod, api: {
    ...mod.api, listGroups: async () => [],
    revision: async () => ({ revision: s.rev, cardRevision: 0 }),
    getElements: async () => ({ ...data(), elements: s.els, revision: s.rev }),
    saveElements: async (_id: string, b: any) => {
      const versions: Record<string, number> = {};
      const conflicts: unknown[] = [];
      for (const u of b.upserts) {
        const there = s.els.find((x) => x.id === u.id);
        if (there && b.base[u.id] !== there.version) { conflicts.push({ id: u.id, version: there.version, deleted: false }); continue; }
        versions[u.id] = (there?.version ?? 0) + 1;
        s.els = [...s.els.filter((x) => x.id !== u.id), { ...u, version: versions[u.id], updatedAt: 0 }];
      }
      return { savedAt: 0, conflicts, versions, revision: ++s.rev };
    },
  } };
});
vi.mock("../src/diagram/NodeEditor", () => ({
  default: (p: any) => <input aria-label="ed" defaultValue={p.initialText} autoFocus
    onKeyDown={(e: any) => { if (e.key === "Enter") p.onEnd("commit", e.target.value); if (e.key === "Escape") p.onEnd("cancel", e.target.value); }} />,
}));
const node = (id: string, text: string, parent: string | null, version = 1) => ({ id, kind: "node", text, data: { type: "mind", parent, order: "a0" }, version, updatedAt: 0 });
const data = () => ({
  space: { id: "mm1", name: "地圖", createdAt: 0, updatedAt: 0, kind: "mindmap" },
  elements: [node("c", "中心", null), node("n1", "原字", "c")], revision: 1, cardRevision: 0, sharedCards: {},
}) as any;

beforeEach(async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  await import("../src/diagram/NodeEditor");
  s.els = data().elements; s.rev = 1;
  vi.useFakeTimers();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe("a mind map changed elsewhere", () => {
  it("takes in a node changed elsewhere while it was open here, once it is closed unchanged; the next edit is kept", async () => {
    const { container } = render(<MindMapPage data={data()} />);
    await wait(3000);
    const n1 = () => container.querySelector('[data-id="n1"]')!;
    fireEvent.doubleClick(n1()); await wait(50);
    s.els = [node("c", "中心", null), node("n1", "別處改的", "c", 2)]; s.rev = 2;
    await wait(11_000);
    fireEvent.keyDown(screen.getByLabelText("ed"), { key: "Escape" });
    await wait(3000);
    expect(n1().textContent).toBe("別處改的");
    fireEvent.doubleClick(n1()); await wait(50);
    const ed = screen.getByLabelText("ed") as HTMLInputElement;
    ed.value = "我的新字";
    fireEvent.keyDown(ed, { key: "Enter" });
    await wait(5000);
    expect(n1().textContent).toBe("我的新字");
    expect(s.els.find((e) => e.id === "n1").text).toBe("我的新字");
  });

  it("shows nodes that arrive after it opened empty", async () => {
    s.rev = 5;
    const { container } = render(<MindMapPage data={{ ...data(), elements: [] }} />);
    await wait(12_000);
    expect(container.querySelector('[data-id="n1"]')!.textContent).toBe("原字");
  });
});
