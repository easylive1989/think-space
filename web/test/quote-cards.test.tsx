import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { buildHighlightCard, type ElementRecord, type ElementSummary } from "@think/shared";

const fake = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const answers = new Map<string, ElementSummary>();
  return {
    answers,
    resolver: {
      get: (id: string) => answers.get(id),
      invalidate: () => {},
      subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    },
  };
});
vi.mock("../src/cards/mention-resolver", async (orig) => ({ ...(await orig<object>()), mentionResolver: fake.resolver }));
import { cardData, fromRecord, toInput } from "../src/canvas/element-mapping";
import { copiedQuotesAsStickies, createQuoteCards } from "../src/canvas/quote-cards";
import { CardView } from "../src/cards/CardView";
import { editingCard } from "../src/cards/card-store";
import { CardSettingsPanel } from "../src/canvas/CardSettings";

afterEach(() => { cleanup(); fake.answers.clear(); act(() => editingCard.set(null)); });

const record = (h: Parameters<typeof buildHighlightCard>[0], label = "快思慢想 p.2"): ElementRecord => {
  const input = buildHighlightCard(h, label, { existing: [] });
  return { ...input, spaceId: "s1", version: 1, updatedAt: 1, cardId: h.id };
};
const fromBook = record({ id: "h1", quote: "系統一運作快速", color: "pink", doc: { kind: "book", id: "b1" } });

describe("a highlight's card on the canvas", () => {
  it("reads its words, colour and source line from the element, and saves them back as stored", () => {
    const el = fromRecord(fromBook);
    expect(cardData(el)).toEqual({ kind: "quote", text: "系統一運作快速\n\n— [[h1|快思慢想 p.2]]", color: "pink", sourced: true });
    const input = toInput(el);
    expect(input).toMatchObject({ id: fromBook.id, kind: "quote", text: fromBook.text });
    expect((input.data as { customData: unknown }).customData).toEqual({ kind: "quote", color: "pink", sourced: true });
    const plain = fromRecord(record({ id: "h2", quote: "紙本", color: "yellow" }));
    expect(cardData(plain)).toEqual({ kind: "quote", text: "紙本", color: "yellow" });
  });

  it("turns a copy made on the canvas (pasted, duplicated) into a sticky note with the same words", () => {
    const known = createQuoteCards({ [fromBook.id]: "h1" });
    const card = fromRecord(fromBook);
    const copy = { ...card, id: "copy1", version: 3 } as typeof card;
    const gone = { ...card, id: "copy2", isDeleted: true } as typeof card;
    expect(copiedQuotesAsStickies([card], known)).toBeNull();
    const out = copiedQuotesAsStickies([card, copy, gone], known)!;
    expect(out[0]).toBe(card);
    expect(out[2]).toBe(gone);
    expect(out[1]).toMatchObject({ id: "copy1", backgroundColor: "#ffc6ff", strokeColor: "#bbbbbb", customData: { kind: "sticky", text: card.customData!.text } });
    expect(out[1]!.version).toBeGreaterThan(3);
    expect(cardData(out[1]!)).toMatchObject({ kind: "sticky", text: "系統一運作快速\n\n— [[h1|快思慢想 p.2]]" });
    expect(known.highlightOf(fromBook.id)).toBe("h1");
    expect(known.highlightOf("copy1")).toBeUndefined();
  });
});

const view = (data: Parameters<typeof CardView>[0]["data"], id = "c1") => (
  <CardView id={id} spaceId="s1" data={data} color="transparent" readOnly={false}
    onCommit={() => {}} onMention={() => {}} />
);

describe("CardView for a highlight's card", () => {
  it("shows the quote over its source, in the highlight's colour, and never opens an editor", () => {
    fake.answers.set("h1", {
      status: "ok", id: "h1", kind: "highlight", label: "思考的快與慢 p.2", color: "pink", quote: "系統一", placements: [],
      doc: { kind: "book", id: "b1", format: "pdf", at: true },
    });
    const { container } = render(view({ kind: "quote", text: "系統一運作快速\n\n— [[h1|快思慢想 p.2]]", color: "pink", sourced: true }));
    const card = container.querySelector(".card")!;
    expect(card.className).toContain("quote");
    expect(card.className).toContain("hl-pink");
    expect(card.querySelector(".quote-text")!.textContent).toBe("系統一運作快速");
    // the source's current name
    expect(card.querySelector(".quote-source")!.textContent).toBe("— 思考的快與慢 p.2");
    expect(card.querySelector(".quote-source a.mention-highlight")).toBeTruthy();
    act(() => editingCard.set("c1"));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows a typed source as text, no source line without one, and 已刪除 when the book is gone", () => {
    const { container, rerender } = render(view({ kind: "quote", text: "習慣是複利\n\n— 原子習慣 p.32", color: "yellow", sourced: true }));
    expect(container.querySelector(".quote-source")!.textContent).toBe("— 原子習慣 p.32");
    rerender(view({ kind: "quote", text: "沒有出處的字", color: "yellow" }));
    expect(container.querySelector(".quote-text")!.textContent).toBe("沒有出處的字");
    expect(container.querySelector(".quote-source")).toBeNull();
    fake.answers.set("h3", { status: "ok", id: "h3", kind: "highlight", label: "已刪除", color: "yellow", quote: "舊", placements: [] });
    rerender(view({ kind: "quote", text: "舊的字\n\n— [[h3|舊書 p.1]]", color: "yellow", sourced: true }, "c3"));
    expect(container.querySelector(".quote-source a.mention-deleted")!.textContent).toBe("已刪除");
  });

  it("leaves out the source line a visitor may not read", () => {
    fake.answers.set("h1", { status: "private", id: "h1" });
    const { container } = render(view({ kind: "quote", text: "系統一運作快速\n\n— [[h1|]]", color: "yellow", sourced: true }));
    expect(container.querySelector(".quote-text")!.textContent).toBe("系統一運作快速");
    expect(container.querySelector(".quote-source")).toBeNull();
    expect(container.textContent).not.toContain("私人內容");
  });
});

describe("CardSettingsPanel for a highlight's card", () => {
  const panel = (highlight: Parameters<typeof CardSettingsPanel>[0]["highlight"]) =>
    render(<CardSettingsPanel cardFontSize={null} cardAlign={null} stickySelected={false} onImageTitle={() => {}} onEmbedTitle={() => {}}
      onFontSize={() => {}} onAlign={() => {}} onColor={() => {}} highlight={highlight} />);

  it("only opens its source: a highlight is changed on the card wall", () => {
    const h = { onOpenSource: vi.fn() };
    panel(h);
    expect([...document.querySelectorAll("legend")].map((l) => l.textContent)).toEqual(["畫線"]);
    expect(screen.queryByRole("group", { name: "畫線顏色" })).toBeNull();
    expect(screen.queryByRole("button", { name: "編輯畫線" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "打開出處" }));
    expect(h.onOpenSource).toHaveBeenCalled();
  });
});

