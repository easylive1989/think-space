import { describe, it, expect } from "vitest";
import type { ElementInput } from "@think/shared";
import { planSave, type StoredVersion } from "../../src/domain/canvas";
import { DomainError } from "../../src/domain/errors";

const el = (id: string): ElementInput => ({ id, kind: "sticky", text: id, data: {} });
const stored = (entries: Record<string, StoredVersion>) => new Map(Object.entries(entries));
const live = (version: number, spaceId = "s1"): StoredVersion => ({ spaceId, version, deleted: false });

describe("planSave", () => {
  it("writes new elements at version 1 and bumps existing ones", () => {
    const plan = planSave("s1", { upserts: [el("new"), el("old")], deletes: [] }, stored({ old: live(4) }));
    expect(plan).toEqual({
      upserts: [{ input: el("new"), version: 1 }, { input: el("old"), version: 5 }],
      deletes: [], conflicts: [], versions: { new: 1, old: 5 },
    });
  });

  it("deletes only live elements of this space", () => {
    const plan = planSave("s1", { upserts: [], deletes: ["a", "gone", "other", "ghost"] },
      stored({ a: live(2), gone: { spaceId: "s1", version: 3, deleted: true }, other: live(1, "s2") }));
    expect(plan.deletes).toEqual([{ id: "a", version: 3 }]);
    expect(plan.versions).toEqual({ a: 3 });
  });

  it("refuses an element of another space", () => {
    expect(() => planSave("s1", { upserts: [el("x"), el("taken")], deletes: [] }, stored({ taken: live(1, "s2") })))
      .toThrowError(new DomainError("element_in_other_space", "taken"));
  });

  it("with a base, refuses changes made to an older copy and writes the rest", () => {
    const plan = planSave("s1", { upserts: [el("a"), el("b")], deletes: ["c"], base: { a: 1, b: 2, c: 1 } },
      stored({ a: live(1), b: live(3), c: { spaceId: "s1", version: 2, deleted: true } }));
    expect(plan.upserts.map((u) => u.input.id)).toEqual(["a"]);
    expect(plan.conflicts).toEqual([{ id: "b", version: 3, deleted: false }, { id: "c", version: 2, deleted: true }]);
    expect(plan.versions).toEqual({ a: 2 });
  });

  it("atomic: an element named twice is written both times or not at all", () => {
    const plan = planSave("s1", { upserts: [el("a"), el("a")], deletes: [], base: { a: 1 }, atomic: true }, stored({ a: live(1) }));
    expect(plan.conflicts).toEqual([]);
    expect(plan.upserts.map((u) => u.version)).toEqual([2, 3]);
    expect(plan.versions).toEqual({ a: 3 });
  });

  it("atomic: one conflict writes nothing", () => {
    const plan = planSave("s1", { upserts: [el("a"), el("b")], deletes: [], base: { a: 1, b: 2 }, atomic: true },
      stored({ a: live(1), b: live(3) }));
    expect(plan).toEqual({ upserts: [], deletes: [], conflicts: [{ id: "b", version: 3, deleted: false }], versions: {} });
  });

  it("sees its own earlier writes within a batch", () => {
    const plan = planSave("s1", { upserts: [el("a")], deletes: ["a"] }, stored({}));
    expect(plan.deletes).toEqual([{ id: "a", version: 2 }]);
    expect(plan.versions).toEqual({ a: 2 });
  });
});
