import { describe, it, expect } from "vitest";
import { buildCard, buildEmbed, sameSharedContent, type ElementInput } from "@think/shared";
import { planSave, type StoredVersion } from "../../src/domain/canvas";
import { DomainError } from "../../src/domain/errors";
import {
  copiesLeavingOnRestore, copyInPlaceOf, elementSeenBy, placementsSeenBy, planCopyUpdates, planPlacement as plan, planUnshare, revisionsSeenBy,
  sharedCardsSeenBy, spacesShowingUpdates, type CardCopy,
} from "../../src/domain/shared-card";

const note = (text: string, patch: Record<string, unknown> = {}): ElementInput => {
  const card = buildCard({ kind: "sticky", text, x: 0, y: 0, index: "a0" });
  return { ...card, data: { ...(card.data as object), ...patch } };
};
const copyOf = (el: ElementInput, o: { id: string; spaceId: string; version?: number; deleted?: boolean; cardId?: string }): CardCopy => ({
  ...el, id: o.id, data: { ...(el.data as object), id: o.id }, spaceId: o.spaceId, version: o.version ?? 1,
  deleted: o.deleted ?? false, cardId: o.cardId ?? "c",
});
const storedOf = (copies: CardCopy[]) =>
  new Map<string, StoredVersion>(copies.map((c) => [c.id, { spaceId: c.spaceId, version: c.version, deleted: c.deleted, cardId: c.cardId }]));

describe("planCopyUpdates", () => {
  const original = note("舊內容");
  const a = copyOf(original, { id: "a", spaceId: "s1", version: 3 });
  const b = copyOf(original, { id: "b", spaceId: "s2", version: 7 });
  const gone = copyOf(original, { id: "gone", spaceId: "s3", version: 2, deleted: true });
  const copies = [a, b, gone];
  const save = (input: ElementInput, base?: Record<string, number>, atomic?: boolean) =>
    planSave("s1", { upserts: [input], deletes: [], ...(base ? { base } : {}), ...(atomic ? { atomic } : {}) }, storedOf(copies));

  it("gives every other copy, deleted ones too, the new text at its next version, leaving it where it is", () => {
    const edited = { ...a, text: "新內容" } as ElementInput;
    const updates = planCopyUpdates(save(edited), storedOf(copies), copies);
    expect(updates.map((u) => [u.id, u.spaceId, u.version, u.deleted])).toEqual([["b", "s2", 8, false], ["gone", "s3", 3, true]]);
    for (const u of updates) {
      expect(u.input.text).toBe("新內容");
      expect(sameSharedContent(u.input, edited)).toBe(true);
      expect((u.input.data as { id: string }).id).toBe(u.id);
    }
  });

  it("passes on a new colour, font size or alignment", () => {
    const edited = { ...a, data: { ...(a.data as object), backgroundColor: "#a0c4ff", customData: { kind: "sticky", fontSize: 24 } } };
    const updates = planCopyUpdates(save(edited), storedOf(copies), copies);
    expect(updates.map((u) => u.id)).toEqual(["b", "gone"]);
    expect(updates[0]!.input.data).toMatchObject({ backgroundColor: "#a0c4ff", customData: { kind: "sticky", fontSize: 24 } });
  });

  it("changes nothing elsewhere when only the copy's place changed", () => {
    const moved = { ...a, data: { ...(a.data as object), x: 400, y: 90, width: 500, angle: 1, index: "z9" } };
    expect(planCopyUpdates(save(moved), storedOf(copies), copies)).toEqual([]);
  });

  it("leaves alone a copy that already reads the same", () => {
    const sameAsEdit = copyOf(note("新內容"), { id: "b", spaceId: "s2", version: 7 });
    const list = [a, sameAsEdit, gone];
    const edited = { ...a, text: "新內容" } as ElementInput;
    const plan = planSave("s1", { upserts: [edited], deletes: [] }, storedOf(list));
    expect(planCopyUpdates(plan, storedOf(list), list).map((u) => u.id)).toEqual(["gone"]);
  });

  it("passes nothing on from a write that was refused", () => {
    const edited = { ...a, text: "新內容" } as ElementInput;
    expect(planCopyUpdates(save(edited, { a: 2 }), storedOf(copies), copies)).toEqual([]);
    expect(planCopyUpdates(save(edited, { a: 2 }, true), storedOf(copies), copies)).toEqual([]);
  });

  it("ignores elements that are not shared, and new ones", () => {
    const plain = note("單獨的", { id: "p" });
    const stored = new Map<string, StoredVersion>([["p", { spaceId: "s1", version: 1, deleted: false }]]);
    const plan = planSave("s1", { upserts: [{ ...plain, text: "改了" }, note("全新", { id: "n" })], deletes: [] }, stored);
    expect(planCopyUpdates(plan, stored, copies)).toEqual([]);
  });

  it("passes nothing on from a copy written as something that is not that card any more", () => {
    // e.g. Excalidraw's link editor gave a card a link that makes it a plain shape, with no text
    const shape = { ...a, kind: "shape", text: "" } as ElementInput;
    expect(planCopyUpdates(save(shape), storedOf(copies), copies)).toEqual([]);
    const embed = { ...a, kind: "embed", text: "https://example.com" } as ElementInput;
    expect(planCopyUpdates(save(embed), storedOf(copies), copies)).toEqual([]);
  });

  it("leaves alone a copy that is not that kind of element any more", () => {
    const shape = { ...b, kind: "shape", text: "" } as CardCopy;
    const all = [a, shape, gone];
    const edited = { ...a, text: "新內容" } as ElementInput;
    const plan = planSave("s1", { upserts: [edited], deletes: [] }, storedOf(all));
    expect(planCopyUpdates(plan, storedOf(all), all).map((u) => u.id)).toEqual(["gone"]);
  });

  it("deleting a copy changes no other copy", () => {
    const plan = planSave("s1", { upserts: [], deletes: ["a"] }, storedOf(copies));
    expect(planCopyUpdates(plan, storedOf(copies), copies)).toEqual([]);
  });

  it("passes nothing on from an embed: a board's embed is its own (2026-12-10), even one still marked shared", () => {
    const embed = buildEmbed({ url: "https://example.com/a", title: "A", x: 0, y: 0, index: "a0" });
    const ea = copyOf(embed, { id: "ea", spaceId: "s1", cardId: "e" });
    const eb = copyOf(embed, { id: "eb", spaceId: "s2", cardId: "e" });
    const list = [ea, eb];
    const edited = { ...ea, text: "B\nhttps://example.com/b", data: { ...(ea.data as object), link: "https://example.com/b", customData: { title: "B" } } };
    const plan = planSave("s1", { upserts: [edited], deletes: [] }, storedOf(list));
    expect(planCopyUpdates(plan, storedOf(list), list)).toEqual([]);
  });
});

describe("spacesShowingUpdates", () => {
  it("lists each space with a live copy rewritten, once", () => {
    const n = note("t");
    const updates = [
      { id: "b", spaceId: "s2", version: 2, deleted: false, input: n },
      { id: "c", spaceId: "s3", version: 2, deleted: true, input: n },
      { id: "d", spaceId: "s2", version: 2, deleted: false, input: n },
    ];
    expect(spacesShowingUpdates(updates)).toEqual(["s2"]);
  });
});

describe("planPlacement", () => {
  const source = { id: "a", spaceId: "s1", kind: "sticky" as const, deleted: false };
  const noNewCard = (): string => { throw new Error("no new card expected"); };
  const planPlacement = (src: Parameters<typeof plan>[0], copies: readonly CardCopy[], spaceId: string, newCardId = noNewCard) =>
    plan(src, copies, spaceId, newCardId);

  it("makes a new card of an element shown in one space only, never named after an element", () => {
    // a card named after its first element would be joined again by that element after it left the card
    expect(planPlacement(source, [], "s2", () => "card-1")).toEqual({ cardId: "card-1", sourceJoins: true });
  });

  it("adds to the card an element already is a copy of", () => {
    const copies = [copyOf(note("t"), { id: "a", spaceId: "s1", cardId: "c" }), copyOf(note("t"), { id: "b", spaceId: "s2", cardId: "c" })];
    expect(planPlacement({ ...source, cardId: "c" }, copies, "s3")).toEqual({ cardId: "c", sourceJoins: false });
  });

  it("refuses a space that shows the card already", () => {
    expect(() => planPlacement(source, [], "s1")).toThrowError(new DomainError("already_in_space"));
    const copies = [copyOf(note("t"), { id: "a", spaceId: "s1" }), copyOf(note("t"), { id: "b", spaceId: "s2" })];
    expect(() => planPlacement({ ...source, cardId: "c" }, copies, "s2")).toThrowError(new DomainError("already_in_space"));
  });

  it("allows a space whose copy was deleted", () => {
    const copies = [copyOf(note("t"), { id: "a", spaceId: "s1" }), copyOf(note("t"), { id: "b", spaceId: "s2", deleted: true })];
    expect(planPlacement({ ...source, cardId: "c" }, copies, "s2")).toEqual({ cardId: "c", sourceJoins: false });
  });

  it("refuses what is missing, deleted, or not a card", () => {
    expect(() => planPlacement(undefined, [], "s2")).toThrowError(new DomainError("card_not_found"));
    expect(() => planPlacement({ ...source, deleted: true }, [], "s2")).toThrowError(new DomainError("card_not_found"));
    for (const kind of ["image", "frame", "shape"] as const) {
      expect(() => planPlacement({ ...source, kind }, [], "s2")).toThrowError(new DomainError("card_not_found"));
    }
  });
});

describe("planUnshare", () => {
  const n = note("t");
  const a = copyOf(n, { id: "a", spaceId: "s1" });
  const b = copyOf(n, { id: "b", spaceId: "s2" });
  const c = copyOf(n, { id: "c", spaceId: "s3" });
  const gone = copyOf(n, { id: "gone", spaceId: "s4", deleted: true });

  it("takes only this copy out of the card while two or more stay", () => {
    expect(planUnshare(a, "s1", [a, b, c, gone])).toEqual(["a"]);
  });

  it("also frees the last copy left, which is then shown in one space only", () => {
    expect(planUnshare(a, "s1", [a, b, gone])).toEqual(["a", "b"]);
  });

  it("does nothing to an element that is not shared", () => {
    expect(planUnshare({ id: "p", spaceId: "s1", deleted: false }, "s1", [])).toEqual([]);
  });

  it("refuses an element that is missing, deleted, or in another space", () => {
    expect(() => planUnshare(undefined, "s1", [])).toThrowError(new DomainError("card_not_found"));
    expect(() => planUnshare(gone, "s4", [a, b, gone])).toThrowError(new DomainError("card_not_found"));
    expect(() => planUnshare(b, "s1", [a, b])).toThrowError(new DomainError("card_not_found"));
  });
});

describe("copyInPlaceOf", () => {
  const first = { id: "a" };
  const second = { id: "b" };

  it("is the card's first live copy, to the owner only", () => {
    expect(copyInPlaceOf("owner", [first, second])).toBe(first);
    expect(copyInPlaceOf("owner", [])).toBeUndefined();
    expect(copyInPlaceOf("visitor", [first, second])).toBeUndefined();
  });
});

describe("what a viewer is told about shared cards", () => {
  it("tells a visitor neither which card an element is a copy of nor that another space rewrote it", () => {
    const el = { id: "b", text: "t", cardId: "a" };
    expect(elementSeenBy("owner", el)).toEqual(el);
    expect(elementSeenBy("visitor", el)).toEqual({ id: "b", text: "t" });
    expect(elementSeenBy("visitor", { id: "c", text: "t" })).toEqual({ id: "c", text: "t" });
    // to a visitor, a card rewritten from another space is one more change to this one
    expect(revisionsSeenBy("owner", { revision: 5, cardRevision: 2 })).toEqual({ revision: 5, cardRevision: 2 });
    expect(revisionsSeenBy("visitor", { revision: 5, cardRevision: 2 })).toEqual({ revision: 7, cardRevision: 0 });
  });

  it("tells a visitor nothing of the other spaces a card is in, public ones too, but the copy a mention opens", () => {
    const here = { id: "a", spaceId: "s1", spaceName: "公開 A" };
    const there = { id: "c", spaceId: "s3", spaceName: "公開 C" };
    expect(sharedCardsSeenBy("owner", () => ({ a: [there] }))).toEqual({ a: [there] });
    expect(sharedCardsSeenBy("visitor", () => { throw new Error("not even worked out"); })).toEqual({});
    expect(placementsSeenBy("owner", () => [here, there])).toEqual([here, there]);
    expect(placementsSeenBy("visitor", () => [here, there])).toEqual([]);
    // a mention of a deleted copy opens the copy standing in for it, and names that one alone
    expect(placementsSeenBy("visitor", () => [here, there], there)).toEqual([there]);
    expect(placementsSeenBy("owner", () => [here, there], there)).toEqual([here, there]);
  });
});

describe("copiesLeavingOnRestore", () => {
  const b = copyOf(note("t"), { id: "b", spaceId: "s2", version: 2, deleted: true });
  const restore = (stored: Map<string, StoredVersion>) => planSave("s2", { upserts: [b], deletes: [] }, stored);

  it("takes a restored copy out of its card when its space shows the card again by now", () => {
    const stored = storedOf([b]);
    expect(copiesLeavingOnRestore(restore(stored), stored, [{ id: "b2", spaceId: "s2", cardId: "c" }, { id: "a", spaceId: "s1", cardId: "c" }]))
      .toEqual(["b"]);
  });

  it("keeps it in the card when the same save deletes the copy that took its place (two undos at once)", () => {
    const b2 = copyOf(note("t"), { id: "b2", spaceId: "s2" });
    const stored = storedOf([b, b2]);
    const plan = planSave("s2", { upserts: [b], deletes: ["b2"] }, stored);
    expect(copiesLeavingOnRestore(plan, stored, [{ id: "b2", spaceId: "s2", cardId: "c" }, { id: "a", spaceId: "s1", cardId: "c" }]))
      .toEqual([]);
  });

  it("keeps it in the card otherwise, and leaves live and unshared writes alone", () => {
    const stored = storedOf([b]);
    expect(copiesLeavingOnRestore(restore(stored), stored, [{ id: "a", spaceId: "s1", cardId: "c" }])).toEqual([]);
    const live = storedOf([{ ...b, deleted: false }]);
    expect(copiesLeavingOnRestore(restore(live), live, [{ id: "b2", spaceId: "s2", cardId: "c" }])).toEqual([]);
  });
});
