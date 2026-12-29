import { describe, it, expect, vi, afterEach } from "vitest";
import { Profiler } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ElementSummary } from "@think/shared";

const fake = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const answers = new Map<string, ElementSummary>();
  return {
    answers,
    emit: () => listeners.forEach((l) => l()),
    resolver: {
      get: (id: string) => answers.get(id),
      invalidate: () => {},
      subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    },
  };
});
vi.mock("../src/cards/mention-resolver", async (orig) => ({ ...(await orig<object>()), mentionResolver: fake.resolver }));
import type { Editor } from "@tiptap/core";
import { CardView } from "../src/cards/CardView";
import { StickyEditor } from "../src/cards/StickyEditor";
import { stickyToDoc } from "../src/cards/sticky-doc";
import { editingCard } from "../src/cards/card-store";

afterEach(() => { cleanup(); act(() => editingCard.set(null)); });

// jsdom has no layout; ProseMirror asks for rects when it scrolls the selection into view after focus("end")
const noRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getClientRects ??= noRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
(Text.prototype as unknown as Element).getClientRects ??= noRects;

const sticky = (props: Partial<Parameters<typeof CardView>[0]> = {}) => (
  <CardView id="c1" spaceId="s1" data={{ kind: "sticky", text: "重點" }} color="#fff3a3" readOnly={false}
    onCommit={() => {}} onMention={() => {}} {...props} />
);

/** the open card's text editor (its title is a textbox too) */
const textBox = () => document.querySelector(".card-editor .tiptap") as HTMLElement;

/** replaces everything in the open card editor */
const replaceText = (text: string) => {
  const editor = (textBox() as HTMLElement & { editor: Editor }).editor;
  act(() => { editor.chain().selectAll().insertContent(text).run(); });
};

describe("cards", () => {
  it("shows sticky text and switches to an editor when editing", () => {
    const onCommit = vi.fn();
    render(sticky({ onCommit }));
    expect(screen.getByText("重點")).toBeTruthy();
    act(() => editingCard.set("c1"));
    replaceText("新重點");
    fireEvent.keyDown(textBox(), { key: "Escape" });
    expect(onCommit).toHaveBeenCalledWith("c1", "新重點", "");
    expect(editingCard.get()).toBeNull();
  });

  it("shows and edits the text at the card's font size", () => {
    const { container } = render(sticky({ data: { kind: "sticky", text: "大字", fontSize: 24 } }));
    expect((container.querySelector(".card") as HTMLElement).style.fontSize).toBe("24px");
    act(() => editingCard.set("c1"));
    expect((container.querySelector(".card") as HTMLElement).style.fontSize).toBe("24px");
  });

  it("leaves the font size to the stylesheet when the card has none", () => {
    const { container } = render(sticky());
    expect((container.querySelector(".card") as HTMLElement).style.fontSize).toBe("");
  });

  it("re-renders when only the font size changes", () => {
    const { container, rerender } = render(sticky());
    rerender(sticky({ data: { kind: "sticky", text: "重點", fontSize: 18 } }));
    expect((container.querySelector(".card") as HTMLElement).style.fontSize).toBe("18px");
  });

  it("lays a card's text out at its alignment, shown and edited", () => {
    const { container } = render(sticky({ data: { kind: "sticky", text: "置中", textAlign: "center", verticalAlign: "bottom" } }));
    const card = () => container.querySelector(".card") as HTMLElement;
    expect(card().className).toContain("align-center");
    expect(card().className).toContain("valign-bottom");
    // the text sits in its own box, which the card pushes down
    expect(card().querySelector(":scope > .card-text")!.textContent).toBe("置中");
    act(() => editingCard.set("c1"));
    expect(card().className).toContain("align-center");
    expect(card().className).toContain("valign-bottom");
  });

  it("keeps a default card's text directly in the card", () => {
    const { container } = render(sticky());
    const card = container.querySelector(".card") as HTMLElement;
    expect(card.className).toContain("align-left");
    expect(card.className).toContain("valign-top");
    expect(card.querySelector(".card-text")).toBeNull();
  });

  it("follows the card's own alignment", () => {
    const { container } = render(sticky({ data: { kind: "sticky", text: "框", textAlign: "center", verticalAlign: "middle" } }));
    const card = container.querySelector(".card") as HTMLElement;
    expect(card.className).toContain("align-center");
    expect(card.className).toContain("valign-middle");
  });

  it("shows a sticky note's title above its text, and edits it in a line of its own", () => {
    const onCommit = vi.fn();
    const { container } = render(sticky({ onCommit, data: { kind: "sticky", text: "小改變", title: "複利效應" } }));
    expect(container.querySelector(".card-title")!.textContent).toBe("複利效應");
    act(() => editingCard.set("c1"));
    const title = screen.getByRole("textbox", { name: "標題" }) as HTMLInputElement;
    expect(title.value).toBe("複利效應");
    fireEvent.change(title, { target: { value: "  習慣  " } });
    fireEvent.pointerDown(document.body);
    expect(onCommit).toHaveBeenCalledWith("c1", "小改變", "習慣");
  });

  it("draws no title line for a note without a title", () => {
    const { container } = render(sticky());
    expect(container.querySelector(".card-title")).toBeNull();
  });

  it("commits a title taken off, and nothing for a title left as it was", () => {
    const onCommit = vi.fn();
    render(sticky({ onCommit, data: { kind: "sticky", text: "內文", title: "標題" } }));
    act(() => editingCard.set("c1"));
    fireEvent.keyDown(textBox(), { key: "Escape" });
    expect(onCommit).not.toHaveBeenCalled();
    act(() => editingCard.set("c1"));
    fireEvent.change(screen.getByRole("textbox", { name: "標題" }), { target: { value: "" } });
    fireEvent.pointerDown(document.body);
    expect(onCommit).toHaveBeenCalledWith("c1", "內文", "");
  });

  it("goes from the title to the text with Enter", async () => {
    render(sticky({ data: { kind: "sticky", text: "內文", title: "標題" } }));
    act(() => editingCard.set("c1"));
    const title = screen.getByRole("textbox", { name: "標題" });
    title.focus();
    fireEvent.keyDown(title, { key: "Enter" });
    await waitFor(() => expect(document.activeElement).toBe(textBox()));
  });

  it("commits when clicking outside the card", () => {
    const onCommit = vi.fn();
    render(sticky({ onCommit }));
    act(() => editingCard.set("c1"));
    replaceText("外面");
    fireEvent.pointerDown(document.body);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith("c1", "外面", "");
  });

  it("does not commit when nothing changed", () => {
    const onCommit = vi.fn();
    render(sticky({ onCommit }));
    act(() => editingCard.set("c1"));
    fireEvent.keyDown(textBox(), { key: "Escape" });
    expect(onCommit).not.toHaveBeenCalled();
    expect(editingCard.get()).toBeNull();
  });

  it("never opens an editor when read-only", () => {
    render(sticky({ readOnly: true }));
    act(() => editingCard.set("c1"));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("reports mention clicks", () => {
    const onMention = vi.fn();
    render(sticky({ data: { kind: "sticky", text: "看 [[t9|目標]]" }, onMention }));
    fireEvent.click(screen.getByText("目標"));
    expect(onMention).toHaveBeenCalledWith("t9");
  });

  it("keeps keyboard events away from the canvas", () => {
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    render(sticky());
    act(() => editingCard.set("c1"));
    fireEvent.keyDown(textBox(), { key: "Delete" });
    document.removeEventListener("keydown", outer);
    expect(outer).not.toHaveBeenCalled();
  });

  describe("copying text selected in a card", () => {
    /** selects the card's text, fires the clipboard event at it and says whether the canvas heard it */
    const canvasHears = (type: "copy" | "cut", { select = true } = {}) => {
      const outer = vi.fn();
      document.addEventListener(type, outer);
      const text = screen.getByText("重點");
      const range = document.createRange();
      range.selectNodeContents(text);
      if (!select) range.collapse(true);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      fireEvent(text, new Event(type, { bubbles: true, cancelable: true }));
      document.removeEventListener(type, outer);
      sel.removeAllRanges();
      return outer.mock.calls.length > 0;
    };

    it("leaves copy and cut of selected words to the browser instead of the canvas", () => {
      render(sticky());
      expect(canvasHears("copy")).toBe(false);
      expect(canvasHears("cut")).toBe(false);
    });

    it("does the same while the card is being edited", () => {
      render(sticky());
      act(() => editingCard.set("c1"));
      expect(canvasHears("copy")).toBe(false);
      expect(canvasHears("cut")).toBe(false);
    });

    it("still lets the canvas copy the card when no text is selected", () => {
      render(sticky());
      expect(canvasHears("copy", { select: false })).toBe(true);
    });
  });

  it("shows the current label of a mentioned card", () => {
    fake.answers.set("t", { status: "ok", id: "t", spaceId: "s2", spaceName: "別本書", kind: "sticky", label: "新名" });
    render(sticky({ data: { kind: "sticky", text: "看 [[t|舊名]]" } }));
    expect(screen.getByText("新名 · 別本書")).toBeTruthy();
  });

  it("shows a mentioned space by its current name, with its own style", () => {
    fake.answers.set("s9", { status: "ok", id: "s9", spaceId: "s9", spaceName: "新書名", kind: "space", label: "新書名" });
    const { container } = render(sticky({ data: { kind: "sticky", text: "讀 [[s9|舊書名]]" } }));
    expect(screen.getByText("新書名")).toBeTruthy();
    expect(container.querySelector("a.mention.mention-space")).toBeTruthy();
  });

  it("shows deleted and private targets without their old names", () => {
    fake.answers.set("d", { status: "deleted", id: "d" });
    fake.answers.set("p", { status: "private", id: "p" });
    render(sticky({ data: { kind: "sticky", text: "[[d|舊一]] [[p|舊二]]" } }));
    expect(screen.getByText("已刪除的內容")).toBeTruthy();
    expect(screen.getByText("私人內容")).toBeTruthy();
    expect(screen.queryByText("舊二")).toBeNull();
  });

  it("does not re-render cards without mentions when summaries arrive", () => {
    let renders = 0;
    render(<Profiler id="p" onRender={() => { renders++; }}>{sticky({ data: { kind: "sticky", text: "沒有提及" } })}</Profiler>);
    const before = renders;
    act(() => { fake.answers.set("zz", { status: "deleted", id: "zz" }); fake.emit(); });
    expect(renders).toBe(before);
  });

  it("colors words of a sticky note too and commits them as markers", async () => {
    const onCommit = vi.fn();
    render(sticky({ onCommit, data: { kind: "sticky", text: "股票市場表現\n不佳" } }));
    act(() => editingCard.set("c1"));
    const red = await screen.findByRole("button", { name: "文字顏色：紅" });
    // after the editor has taken focus at the end
    await new Promise((r) => requestAnimationFrame(r));
    const editor = (textBox() as HTMLElement & { editor: Editor }).editor;
    act(() => { editor.commands.setTextSelection({ from: 1, to: 5 }); });
    fireEvent.click(red);
    fireEvent.pointerDown(document.body);
    expect(onCommit).toHaveBeenCalledWith("c1", "{{red|股票市場}}表現\n不佳", "");
  });

  it("stores nothing when a card is opened and closed without a change, even if the editor would rewrite it", async () => {
    const onSticky = vi.fn();
    render(<StickyEditor initialText="{{red|a}}{{red|b}} [[c1|x|y]]" spaceId="s1" onCommit={onSticky} />);
    fireEvent.pointerDown(document.body);
    expect(onSticky).toHaveBeenCalledWith({ text: "{{red|a}}{{red|b}} [[c1|x|y]]", title: "" });
  });

  it("keeps a colored span from ending early when its words contain braces", async () => {
    const onCommit = vi.fn();
    let editor!: Editor;
    render(<StickyEditor initialText="a}}b" spaceId="s1" onCommit={onCommit} onEditor={(e) => { editor = e; }} />);
    await waitFor(() => expect(editor).toBeTruthy());
    act(() => { editor.chain().selectAll().setTextColor("red").run(); });
    fireEvent.pointerDown(document.body);
    expect(onCommit).toHaveBeenCalledWith({ text: "{{red|a｝｝b}}", title: "" });
  });

  it("colors the selected words from the color bar without closing the editor", async () => {
    const onCommit = vi.fn();
    let editor!: Editor;
    render(<StickyEditor initialText="股票市場表現不佳" spaceId="s1" onCommit={onCommit} onEditor={(e) => { editor = e; }} />);
    const red = await screen.findByRole("button", { name: "文字顏色：紅" }) as HTMLButtonElement;
    expect(red.disabled).toBe(true);
    act(() => { editor.commands.setTextSelection({ from: 1, to: 5 }); });
    expect(red.disabled).toBe(false);
    fireEvent.pointerDown(red);
    fireEvent.click(red);
    expect(onCommit).not.toHaveBeenCalled();
    expect(red.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "文字顏色：預設" }));
    act(() => { editor.commands.setTextSelection({ from: 1, to: 3 }); });
    fireEvent.click(screen.getByRole("button", { name: "文字顏色：藍" }));
    fireEvent.pointerDown(document.body);
    expect(onCommit).toHaveBeenCalledWith({ text: "{{blue|股票}}市場表現不佳", title: "" });
  });

  it("gives the words so far to the board while typing, and all of them as one change to undo at the end", async () => {
    const onCommit = vi.fn();
    let text = "甲";
    const view = () => <CardView id="c1" spaceId="s1" data={{ kind: "sticky", text }} color="#fff" readOnly={false} onCommit={onCommit} onMention={() => {}} />;
    onCommit.mockImplementation((_id: string, now: string) => { text = now; });
    const { rerender } = render(view());
    act(() => editingCard.set("c1"));
    await waitFor(() => expect(textBox()).toBeTruthy());
    const editor = (textBox() as HTMLElement & { editor: Editor }).editor;
    act(() => { editor.commands.insertContentAt(2, "乙"); });
    await waitFor(() => expect(onCommit).toHaveBeenCalledWith("c1", "甲乙", "", true), { timeout: 3000 });
    rerender(view());
    // back as it was: what was synced goes back too
    act(() => { editor.commands.setContent(stickyToDoc("甲")); });
    fireEvent.pointerDown(document.body);
    expect(onCommit).toHaveBeenLastCalledWith("c1", "甲", "");
  });
});
