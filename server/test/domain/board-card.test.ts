import { describe, it, expect } from "vitest";
import { planBoardCards } from "../../src/domain/board-card";
import type { SavePlan } from "../../src/domain/canvas";

const board = (id: string, space: unknown, extra: Record<string, unknown> = {}) => ({
  input: { id, kind: "board" as const, text: "whatever", data: { type: "embeddable", x: 1, link: "https://example.com/", customData: { kind: "board", space, ...extra } } },
  version: 1,
});
const sticky = { input: { id: "n1", kind: "sticky" as const, text: "便利貼", data: { x: 0 } }, version: 1 };
const plan = (...upserts: SavePlan["upserts"]): SavePlan =>
  ({ upserts, deletes: [], conflicts: [], versions: Object.fromEntries(upserts.map((u) => [u.input.id, u.version])) });

describe("planBoardCards", () => {
  it("writes a board card as nothing but its space: a nameless mention of it, and its customData", () => {
    const out = planBoardCards(plan(board("b1", "s2", { title: "舊名稱", cover: "x" }), sticky), undefined, "s1");
    expect(out.upserts).toEqual([
      { input: { id: "b1", kind: "board", text: "[[s2|]]", data: { type: "embeddable", x: 1, link: "thinkspace://card/b1", customData: { kind: "board", space: "s2" } } }, version: 1 },
      sticky,
    ]);
    expect(out.conflicts).toEqual([]);
  });

  it("refuses a board card with no space, a bad one, or its own space", () => {
    const out = planBoardCards(plan(board("b1", undefined), board("b2", "bad id!"), board("b3", "s1"), sticky), undefined, "s1");
    expect(out.upserts).toEqual([sticky]);
    expect(out.conflicts).toEqual([
      { id: "b1", version: 0, deleted: true }, { id: "b2", version: 0, deleted: true }, { id: "b3", version: 0, deleted: true },
    ]);
    expect(out.versions).toEqual({ n1: 1 });
  });

  it("refuses the whole save when atomic", () => {
    const out = planBoardCards(plan(board("b3", "s1"), sticky), true, "s1");
    expect(out.upserts).toEqual([]);
    expect(out.versions).toEqual({});
    expect(out.conflicts).toEqual([{ id: "b3", version: 0, deleted: true }]);
  });

  it("leaves a save with no board card as it is", () => {
    const p = plan(sticky);
    expect(planBoardCards(p, undefined, "s1")).toBe(p);
  });
});
