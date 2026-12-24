import { describe, it, expect } from "vitest";
import type { ElementInput, HighlightRecord } from "@think/shared";
import { planSave, type StoredVersion } from "../../src/domain/canvas";
import { planQuoteCards } from "../../src/domain/highlight-card";

const highlight: HighlightRecord = {
  id: "h1", quote: "系統一很快", color: "pink", doc: { kind: "book", id: "b1" }, locator: { kind: "pdf", page: 4 }, where: "p.4",
  version: 3, createdAt: 1, updatedAt: 2,
};
const highlights = new Map([["h1", { highlight, label: "快思慢想 p.4" }]]);

const quote = (id: string, extra: Partial<ElementInput> = {}): ElementInput => ({
  id, kind: "quote", text: "改過的字",
  data: { id, type: "embeddable", x: 50, y: 60, width: 300, height: 200, link: `thinkspace://card/${id}`, customData: { kind: "quote", color: "blue" } },
  ...extra,
});
const sticky = (id: string): ElementInput => ({ id, kind: "sticky", text: "s", data: { id, type: "embeddable", customData: { kind: "sticky" } } });

const stored = (entries: Record<string, StoredVersion>) => new Map(Object.entries(entries));
const copy = (version = 1, extra: Partial<StoredVersion> = {}): StoredVersion =>
  ({ spaceId: "s1", version, deleted: false, kind: "quote", cardId: "h1", ...extra });

describe("planQuoteCards", () => {
  it("writes a highlight's card with the highlight's text and look, keeping where the canvas put it", () => {
    const before = stored({ q1: copy(2) });
    const plan = planQuoteCards(planSave("s1", { upserts: [quote("q1")], deletes: [], base: { q1: 2 } }, before), false, before, highlights, []);
    expect(plan.conflicts).toEqual([]);
    expect(plan.versions).toEqual({ q1: 3 });
    const written = plan.upserts[0]!.input;
    expect(written.kind).toBe("quote");
    expect(written.text).toBe("系統一很快\n\n— [[h1|快思慢想 p.4]]");
    expect(written.data).toMatchObject({ x: 50, y: 60, width: 300, height: 200, customData: { kind: "quote", color: "pink", sourced: true } });
  });

  it("leaves everything else alone", () => {
    const before = stored({ n1: { spaceId: "s1", version: 1, deleted: false, kind: "sticky" } });
    const saved = planSave("s1", { upserts: [sticky("n1"), sticky("n2")], deletes: [], base: { n1: 1, n2: 0 } }, before);
    expect(planQuoteCards(saved, false, before, highlights, [])).toEqual(saved);
  });

  it("refuses a highlight's card the server never made (copied on a canvas, say)", () => {
    const before = stored({ q2: { spaceId: "s1", version: 1, deleted: false, kind: "quote" } });
    const plan = planQuoteCards(planSave("s1", { upserts: [quote("q1"), quote("q2")], deletes: [], base: { q1: 0, q2: 1 } }, before), false, before, highlights, []);
    expect(plan.upserts).toEqual([]);
    expect(plan.versions).toEqual({});
    expect(plan.conflicts).toEqual([{ id: "q1", version: 0, deleted: true }, { id: "q2", version: 1, deleted: false }]);
  });

  it("refuses a card of a highlight that is gone", () => {
    const before = stored({ q1: copy(1, { cardId: "gone" }) });
    const plan = planQuoteCards(planSave("s1", { upserts: [quote("q1")], deletes: [] }, before), false, before, highlights, []);
    expect(plan.conflicts).toEqual([{ id: "q1", version: 1, deleted: false }]);
  });

  it("refuses turning a highlight's card into anything else", () => {
    const before = stored({ q1: copy(1) });
    const plan = planQuoteCards(planSave("s1", { upserts: [sticky("q1")], deletes: [] }, before), false, before, highlights, []);
    expect(plan.upserts).toEqual([]);
    expect(plan.conflicts).toEqual([{ id: "q1", version: 1, deleted: false }]);
  });

  it("refuses bringing back a card (an undo) where the highlight has another card by now", () => {
    const before = stored({ q1: copy(2, { deleted: true }) });
    const live = [{ id: "q9", spaceId: "s1", cardId: "h1" }, { id: "q8", spaceId: "s2", cardId: "h1" }];
    const plan = planQuoteCards(planSave("s1", { upserts: [quote("q1")], deletes: [], base: { q1: 2 } }, before), false, before, highlights, live);
    expect(plan.conflicts).toEqual([{ id: "q1", version: 2, deleted: true }]);
    // unless the same save takes that other card away
    const swap = stored({ q1: copy(2, { deleted: true }), q9: copy(4) });
    const swapped = planQuoteCards(planSave("s1", { upserts: [quote("q1")], deletes: ["q9"], base: { q1: 2, q9: 4 } }, swap), false, swap, highlights, live);
    expect(swapped.conflicts).toEqual([]);
    expect(swapped.versions).toEqual({ q1: 3, q9: 5 });
    // and a card brought back where there is no other is fine
    const alone = planQuoteCards(planSave("s1", { upserts: [quote("q1")], deletes: [], base: { q1: 2 } }, before), false, before, highlights, [live[1]!]);
    expect(alone.versions).toEqual({ q1: 3 });
  });

  it("refuses the whole of an atomic save when one card is refused", () => {
    const before = stored({ n1: { spaceId: "s1", version: 1, deleted: false, kind: "sticky" } });
    const saved = planSave("s1", { upserts: [sticky("n1"), quote("q1")], deletes: [], base: { n1: 1, q1: 0 }, atomic: true }, before);
    const plan = planQuoteCards(saved, true, before, highlights, []);
    expect(plan).toEqual({ upserts: [], deletes: [], conflicts: [{ id: "q1", version: 0, deleted: true }], versions: {} });
  });
});
