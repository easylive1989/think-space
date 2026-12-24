import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { BoardPanel, PanelBoardControl } from "../src/space-panel/board-panel";
import { LoopDiagramPage } from "../src/loopdiagram/LoopDiagramPage";

const auth = vi.hoisted(() => ({ owner: true }));
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: auth.owner, loading: false }) }));
const saved = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return {
    ...mod,
    api: {
      ...mod.api,
      listGroups: async () => [],
      revision: async () => ({ revision: 1, cardRevision: 0 }),
      saveElements: async (_id: string, body: unknown) => { saved.calls.push(body); return { conflicts: [], versions: {}, revision: 2 }; },
    },
  };
});
/** the variable's editor (TipTap) as a plain box: Enter ends it, Tab ends it and goes on, Escape takes it back */
vi.mock("../src/diagram/NodeEditor", () => ({
  default: (p: { initialText: string; onEnd(how: string, text: string): void; onText?(read: () => string): void }) => (
    <input aria-label="變數的字" defaultValue={p.initialText} autoFocus
      ref={(el) => { if (el) p.onText?.(() => el.value); }}
      onKeyDown={(e) => {
        const text = (e.target as HTMLInputElement).value;
        if (e.key === "Enter") p.onEnd("commit", text);
        else if (e.key === "Tab") { e.preventDefault(); p.onEnd("tab", text); }
        else if (e.key === "Escape") p.onEnd("cancel", text);
      }} />
  ),
}));

const v = (id: string, text: string, order: string) =>
  ({ id, kind: "node" as const, text, data: { type: "loop", order }, version: 1, createdAt: 0, updatedAt: 0 });
const link = (id: string, from: string, to: string, order: string, sign = "+") =>
  ({ id, kind: "link" as const, text: "", data: { type: "loop", from, to, order, sign }, version: 1, createdAt: 0, updatedAt: 0 });
const chart = (loops?: Record<string, unknown>) =>
  ({ id: "ch", kind: "chart" as const, text: "", data: { type: "loop", ...(loops ? { loops } : {}) }, version: 1, createdAt: 0, updatedAt: 0 });
type Data = Parameters<typeof LoopDiagramPage>[0]["data"];
const dataOf = (elements: unknown[]) => ({
  space: { id: "ld1", name: "循環", createdAt: 0, updatedAt: 0, kind: "loops" as const },
  elements, revision: 1, cardRevision: 0, sharedCards: {},
}) as unknown as Data;
/** 閱讀量 → 想法 → 寫作 → 閱讀量, and 壓力 from 閱讀量 */
const ring = (loops?: Record<string, unknown>) => dataOf([
  chart(loops), v("a", "閱讀量", "a0"), v("b", "想法", "a1"), v("c", "寫作", "a2"), v("d", "壓力", "a3"),
  link("ab", "a", "b", "a4"), link("bc", "b", "c", "a5"), link("ca", "c", "a", "a6"), link("ad", "a", "d", "a7"),
]);

const viewport = () => screen.getByRole("application", { name: "系統循環圖" });
const key = (k: string, extra: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(viewport(), { key: k, ...extra });
const said = (container: HTMLElement, id: string) => container.querySelector(`#loop-${id}`)?.getAttribute("aria-label");
const selectedIds = (container: HTMLElement) => [...container.querySelectorAll(".loop-var.selected, .loop-links g.selected")].map((n) => n.id.slice(5));
const editorBox = () => screen.findByLabelText<HTMLInputElement>("變數的字");
const openList = () => {
  fireEvent.click(screen.getByRole("button", { name: /^迴路/ }));
  return screen.getByRole("dialog", { name: "迴路" });
};
const rows = (list: HTMLElement) => within(list).queryAllByRole("listitem").map((r) => r.querySelector(".loop-row-main")!.textContent);

beforeEach(() => {
  auth.owner = true;
  saved.calls = [];
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  window.history.replaceState(null, "", "/s/ld1");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

describe("a causal loop diagram's page", () => {
  it("starts empty with 新增變數; Tab adds the next variable with a + link, and one with nothing typed goes again", async () => {
    const { container } = render(<LoopDiagramPage data={dataOf([chart()])} />);
    expect(screen.getByText("這張系統循環圖是空的")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "新增變數" }));
    let box = await editorBox();
    fireEvent.change(box, { target: { value: "閱讀量" } });
    fireEvent.keyDown(box, { key: "Tab" });
    box = await editorBox();
    fireEvent.change(box, { target: { value: "想法" } });
    fireEvent.keyDown(box, { key: "Enter" });
    const [first] = [...container.querySelectorAll(".loop-var")].map((n) => n.id.slice(5));
    expect(said(container, first!)).toBe("閱讀量：＋ 到 想法");
    expect(container.querySelector(".loop-empty")).toBeNull();
    key("Tab");
    box = await editorBox();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(container.querySelectorAll(".loop-var")).toHaveLength(2);
    expect(container.querySelectorAll(".loop-links g[data-link]")).toHaveLength(1);
  });

  it("finds the loop and lists it; a − makes it balancing, D marks a delay, both on the line", () => {
    const { container } = render(<LoopDiagramPage data={ring()} />);
    const list = openList();
    expect(rows(list)).toEqual(["R1增強閱讀量 → 想法 → 寫作 → 閱讀量"]);
    expect(container.querySelector(".loop-mark")?.getAttribute("data-label")).toBe("R1");
    fireEvent.focus(viewport());
    key("ArrowDown");
    expect(selectedIds(container)).toEqual(["a"]);
    key("ArrowDown", { altKey: true });
    expect(selectedIds(container)).toEqual(["ab"]);
    key("-");
    const ab = container.querySelector<SVGGElement>("#loop-ab")!;
    expect(ab.dataset.sign).toBe("-");
    expect(ab.querySelector(".loop-sign")?.textContent).toBe("−");
    expect(rows(list)).toEqual(["B1調節閱讀量 → 想法 → 寫作 → 閱讀量"]);
    key("d");
    expect(ab.hasAttribute("data-delay")).toBe(true);
    expect(ab.querySelector(".loop-delay")).not.toBeNull();
    expect(said(container, "a")).toBe("閱讀量：− 到 想法，延遲；＋ 到 壓力");
    key("+");
    key("D");
    expect(ab.dataset.sign).toBe("+");
    expect(ab.hasAttribute("data-delay")).toBe(false);
  });

  it("reverses a link: the loop is gone", () => {
    const { container } = render(<LoopDiagramPage data={ring()} />);
    fireEvent.focus(viewport());
    key("ArrowDown");
    key("ArrowDown", { altKey: true });
    fireEvent.click(screen.getByRole("button", { name: "反轉" }));
    expect(said(container, "b")).toBe("想法：＋ 到 閱讀量；＋ 到 寫作");
    expect(container.querySelector(".loop-mark")).toBeNull();
    expect(screen.getByRole("button", { name: "迴路" })).toBeTruthy();
    expect(within(openList()).getByText("還沒有迴路：把變數連成一圈就會出現")).toBeTruthy();
  });

  it("names a loop, hides its mark and shows it again, kept on the chart by the loop's links", async () => {
    const { container } = render(<LoopDiagramPage data={ring()} />);
    const list = openList();
    fireEvent.click(within(list).getByRole("button", { name: "命名" }));
    const input = within(list).getByRole("textbox", { name: "R1 的名稱" });
    fireEvent.change(input, { target: { value: " 成長 引擎 " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(container.querySelector(".loop-mark-name")?.textContent).toBe("成長 引擎");
    expect(rows(list)[0]).toContain("成長 引擎");
    fireEvent.click(within(list).getByRole("button", { name: "藏起標記" }));
    expect(container.querySelector(".loop-mark")).toBeNull();
    expect(rows(list)).toHaveLength(1);
    fireEvent.click(within(list).getByRole("button", { name: "顯示標記" }));
    expect(container.querySelector(".loop-mark")).not.toBeNull();
    await waitFor(() => expect(JSON.stringify(saved.calls)).toContain("\"ab bc ca\":{\"name\":\"成長 引擎\"}"), { timeout: 3000 });
  });

  it("lights a loop from its row: the rest fades, again puts it out", () => {
    const { container } = render(<LoopDiagramPage data={ring({ "ab bc ca": { name: "成長引擎" } })} />);
    const list = openList();
    const row = within(list).getByRole("button", { name: /^R1 增強 成長引擎/ });
    fireEvent.click(row);
    expect(row.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector(".loop-viewport")!.classList.contains("lit")).toBe(true);
    expect(container.querySelector("#loop-d")!.classList.contains("dim")).toBe(true);
    expect(container.querySelector("#loop-a")!.classList.contains("dim")).toBe(false);
    expect(container.querySelector("#loop-ad")!.classList.contains("dim")).toBe(true);
    fireEvent.click(row);
    expect(container.querySelector(".loop-viewport")!.classList.contains("lit")).toBe(false);
  });

  it("deletes a variable with its links, and 復原 brings them back", () => {
    const { container } = render(<LoopDiagramPage data={ring()} />);
    fireEvent.focus(viewport());
    key("ArrowDown");
    key("Delete");
    expect(container.querySelectorAll(".loop-var")).toHaveLength(3);
    expect(container.querySelectorAll(".loop-links g[data-link]")).toHaveLength(1);
    expect(container.querySelector(".loop-mark")).toBeNull();
    key("z", { metaKey: true });
    expect(container.querySelectorAll(".loop-var")).toHaveLength(4);
    expect(container.querySelector(".loop-mark")).not.toBeNull();
    key("z", { metaKey: true, shiftKey: true });
    expect(container.querySelectorAll(".loop-var")).toHaveLength(3);
  });

  it("pastes Mermaid: signs and delays read, joined to the variables there; words that are no sign are refused", () => {
    const { container } = render(<LoopDiagramPage data={ring()} />);
    viewport().focus();
    const paste = (text: string) => {
      const e = new Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
      e.clipboardData = { getData: () => text };
      act(() => { document.dispatchEvent(e); });
    };
    paste("flowchart LR\n  x[寫作] -->|− 延遲| y[疲勞]\n  y -->|-| x");
    expect(container.querySelectorAll(".loop-var")).toHaveLength(5);
    expect(said(container, "c")).toMatch(/^寫作：＋ 到 閱讀量；− 到 疲勞，延遲$/);
    expect(container.querySelectorAll(".loop-mark")).toHaveLength(2);
    paste("flowchart LR\n  x[寫作] -->|很多| y[睡眠]");
    expect(container.querySelectorAll(".loop-var")).toHaveLength(5);
    expect(screen.getByRole("status").textContent).toBe("有 1 行看不懂，沒有貼上");
  });

  it("copies what is selected as Mermaid", () => {
    render(<LoopDiagramPage data={ring()} />);
    viewport().focus();
    key("ArrowDown");
    key("ArrowDown", { altKey: true });
    let copied = "";
    const copy = new Event("copy", { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    copy.clipboardData = { setData: (_t: string, value: string) => { copied = value; } };
    act(() => { document.dispatchEvent(copy); });
    expect(copy.defaultPrevented).toBe(true);
    expect(copied).toBe("flowchart LR\n  n1[\"閱讀量\"]\n  n2[\"想法\"]\n  n1 -->|\"+\"| n2\n");
  });

  it("links one variable to another with 連到…, never twice", () => {
    const { container } = render(<LoopDiagramPage data={ring()} />);
    fireEvent.focus(viewport());
    key("ArrowDown");
    fireEvent.click(screen.getByRole("button", { name: "連到…" }));
    expect(screen.getByRole("status").textContent).toContain("點要連到的變數");
    // the arrow keys pick (each its nearest that way), Enter links
    let picked: string | null = null;
    for (const k of ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"]) {
      key(k);
      picked = container.querySelector(".loop-var.target")?.id.slice(5) ?? null;
      if (picked && picked !== "b" && picked !== "d") break;
    }
    expect(picked === "c").toBe(true);
    key("Enter");
    expect(said(container, "a")).toBe("閱讀量：＋ 到 想法；＋ 到 壓力；＋ 到 寫作");
  });

  it("saves what is changed", async () => {
    render(<LoopDiagramPage data={ring()} />);
    fireEvent.focus(viewport());
    key("ArrowDown");
    key("Delete");
    await waitFor(() => expect(saved.calls.length).toBeGreaterThan(0), { timeout: 3000 });
  });

  it("only shows the diagram to a visitor, its loops listed and lit: nothing that changes it", () => {
    auth.owner = false;
    const { container } = render(<LoopDiagramPage data={ring({ "ab bc ca": { name: "成長引擎" } })} />);
    const region = screen.getByRole("region", { name: "系統循環圖" });
    expect(screen.queryByRole("button", { name: "＋ 變數" })).toBeNull();
    expect(screen.queryByRole("button", { name: "所有白板" })).toBeNull();
    fireEvent.keyDown(region, { key: "ArrowDown" });
    fireEvent.keyDown(region, { key: "Delete" });
    expect(container.querySelectorAll(".loop-var")).toHaveLength(4);
    expect(container.querySelector(".loop-plus")).toBeNull();
    const list = openList();
    expect(within(list).queryByRole("button", { name: "命名" })).toBeNull();
    expect(within(list).queryByRole("button", { name: "改名" })).toBeNull();
    expect(within(list).queryByRole("button", { name: "藏起標記" })).toBeNull();
    fireEvent.click(within(list).getByRole("button", { name: /^R1 增強 成長引擎/ }));
    expect(container.querySelector(".loop-viewport")!.classList.contains("lit")).toBe(true);
  });
});

const panelOf = (focus?: string): BoardPanel & { control: { current: PanelBoardControl | null } } =>
  ({ go: vi.fn(), reload: vi.fn(), control: { current: null }, ...(focus ? { focus } : {}) });

describe("a causal loop diagram in the panel beside what is read", () => {
  it("has no ← and no sync light, starts at the panel's variable and leaves the page's address alone", () => {
    window.history.replaceState(null, "", "/read/a1?focus=x");
    const { container } = render(<LoopDiagramPage data={ring()} panel={panelOf("b")} />);
    expect(screen.queryByRole("button", { name: "所有白板" })).toBeNull();
    expect(container.querySelector(".sync-light-wrap")).toBeNull();
    const page = container.querySelector<HTMLElement>(".canvas-page")!;
    expect(page.classList.contains("in-panel")).toBe(true);
    expect(selectedIds(container)).toEqual(["b"]);
    expect(window.location.search).toBe("?focus=x");
  });

  it("tells the panel when it may be left, takes no highlights, and stops telling it once gone", async () => {
    const panel = panelOf();
    const { unmount } = render(<LoopDiagramPage data={ring()} panel={panel} />);
    const control = panel.control.current!;
    expect(control.ready()).toBe(true);
    expect(control.placeHighlight).toBeUndefined();
    await expect(control.mayLeave()).resolves.toBe(true);
    unmount();
    expect(panel.control.current).toBeNull();
  });
});
