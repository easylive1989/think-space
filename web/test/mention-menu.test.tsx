import { describe, it, expect, vi, afterEach } from "vitest";
import { createRef } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MentionMenu, type MentionMenuHandle } from "../src/cards/MentionMenu";
import type { Editor } from "@tiptap/core";
import { StickyEditor } from "../src/cards/StickyEditor";
import { docToSticky } from "../src/cards/sticky-doc";

const search = vi.hoisted(() => ({ results: [] as any[] }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, searchMentionTargets: vi.fn(async () => search.results) } };
});

const target = (id: string, label: string, spaceName = "書") => ({ status: "ok", id, spaceId: "s", spaceName, kind: "sticky", label });

afterEach(() => { cleanup(); search.results = []; });

describe("MentionMenu", () => {
  it("lists targets and picks with the keyboard", async () => {
    search.results = [target("a", "甲卡"), target("b", "乙卡", "別本書")];
    const onPick = vi.fn();
    const ref = createRef<MentionMenuHandle>();
    render(<MentionMenu ref={ref} query="卡" spaceId="s" position={{ left: 0, top: 0 }} onPick={onPick} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText("乙卡")).toBeTruthy());
    expect(screen.getByText("別本書")).toBeTruthy();
    act(() => { ref.current!.onKeyDown("ArrowDown"); });
    act(() => { ref.current!.onKeyDown("Enter"); });
    expect(onPick).toHaveBeenCalledWith({ id: "b", label: "乙卡" });
  });

  it("offers to make a card from what was typed, after the targets found, by click or keyboard", async () => {
    search.results = [target("a", "甲卡")];
    const onCreate = vi.fn();
    const ref = createRef<MentionMenuHandle>();
    render(<MentionMenu ref={ref} query=" 複利 " spaceId="" position={{ left: 0, top: 0 }} onPick={() => {}} onCreate={onCreate} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText("甲卡")).toBeTruthy());
    expect(screen.getByText("＋ 建立卡片「複利」")).toBeTruthy();
    act(() => { ref.current!.onKeyDown("ArrowDown"); });
    act(() => { ref.current!.onKeyDown("Enter"); });
    expect(onCreate).toHaveBeenCalledWith("複利");
  });

  it("offers it when nothing is found, and not for an empty query or without onCreate", async () => {
    const onCreate = vi.fn();
    const { rerender } = render(<MentionMenu query="新的" spaceId="" position={{ left: 0, top: 0 }} onPick={() => {}} onCreate={onCreate} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText("＋ 建立卡片「新的」")).toBeTruthy());
    fireEvent.click(screen.getByText("＋ 建立卡片「新的」"));
    expect(onCreate).toHaveBeenCalledWith("新的");
    rerender(<MentionMenu query="" spaceId="" position={{ left: 0, top: 0 }} onPick={() => {}} onCreate={onCreate} onClose={() => {}} />);
    await waitFor(() => expect(screen.queryByText(/建立卡片/)).toBeNull());
    rerender(<MentionMenu query="新的" spaceId="" position={{ left: 0, top: 0 }} onPick={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText("找不到符合的卡片、文章、畫線或白板")).toBeTruthy());
    expect(screen.queryByText(/建立卡片/)).toBeNull();
  });

  it("shows a titled sticky note by its title, the start of its text under it", async () => {
    search.results = [{ ...target("t1", "複利效應"), excerpt: "小改變每天累積" }];
    const onPick = vi.fn();
    render(<MentionMenu query="複利" spaceId="s" position={{ left: 0, top: 0 }} onPick={onPick} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText("複利效應")).toBeTruthy());
    expect(screen.getByText("小改變每天累積")).toBeTruthy();
    fireEvent.click(screen.getByText("複利效應"));
    expect(onPick).toHaveBeenCalledWith({ id: "t1", label: "複利效應" });
  });

  it("offers whole spaces, marked as books", async () => {
    search.results = [{ status: "ok", id: "s2", spaceId: "s2", spaceName: "原子習慣", kind: "space", label: "原子習慣" }];
    const onPick = vi.fn();
    render(<MentionMenu query="原子" spaceId="s" position={{ left: 0, top: 0 }} onPick={onPick} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText("原子習慣")).toBeTruthy());
    expect(screen.getAllByText("原子習慣")).toHaveLength(1);
    expect(screen.getByText("白板")).toBeTruthy();
    fireEvent.click(screen.getByText("原子習慣"));
    expect(onPick).toHaveBeenCalledWith({ id: "s2", label: "原子習慣" });
  });

  it("offers highlights: their colour, source and the start of their words, and the spaces they are in", async () => {
    search.results = [
      { status: "ok", id: "h1", kind: "highlight", label: "快思慢想 p.12", color: "green", quote: "系統一運作快速，自動", placements: [{ id: "e1", spaceId: "s1", spaceName: "讀書會" }],
        doc: { kind: "book", id: "b1", format: "pdf", at: true } },
      { status: "ok", id: "h2", kind: "highlight", label: "沒有出處的字", color: "yellow", quote: "沒有出處的字", placements: [] },
    ];
    const onPick = vi.fn();
    render(<MentionMenu query="系統" spaceId="s" position={{ left: 0, top: 0 }} onPick={onPick} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText("快思慢想 p.12")).toBeTruthy());
    const [book, typed] = screen.getAllByRole("option");
    expect(book!.querySelector(".hl-dot")!.className).toContain("hl-green");
    expect(book!.textContent).toContain("系統一運作快速，自動");
    expect(book!.textContent).toContain("畫線 · 讀書會");
    // named by its words: they are not said twice
    expect(typed!.textContent!.match(/沒有出處的字/g)).toHaveLength(1);
    fireEvent.click(book!);
    expect(onPick).toHaveBeenCalledWith({ id: "h1", label: "快思慢想 p.12" });
  });

  it("says when nothing matches", async () => {
    render(<MentionMenu query="沒有" spaceId="s" position={{ left: 0, top: 0 }} onPick={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText("找不到符合的卡片、文章、畫線或白板")).toBeTruthy());
  });
});

describe("sticky editor mentions", () => {
  // types into the sticky editor the way a keyboard would, so the suggestion plugin sees it
  async function open(onCommit = vi.fn()) {
    let editor!: Editor;
    render(<StickyEditor initialText="" spaceId="s" onCommit={onCommit} onEditor={(e) => { editor = e; }} />);
    await waitFor(() => expect(editor).toBeTruthy());
    const type = (text: string) => act(() => { editor.chain().focus().insertContent(text).run(); });
    return { editor: () => editor, type, onCommit };
  }
  const text = (editor: Editor) => docToSticky(editor.state.doc);

  // Escape and Enter in the menu are driven by real key presses in e2e (scenarios/mentions)
  it("does not commit when the menu is clicked", async () => {
    search.results = [target("c1", "認知偏誤")];
    const s = await open();
    s.type("[[認");
    await waitFor(() => expect(screen.getByText("認知偏誤")).toBeTruthy());
    fireEvent.pointerDown(screen.getByText("認知偏誤"));
    fireEvent.click(screen.getByText("認知偏誤"));
    expect(s.onCommit).not.toHaveBeenCalled();
    expect(text(s.editor())).toBe("[[c1|認知偏誤]] ");
  });
});
