import { describe, it, expect } from "vitest";
import { planPageCards } from "../../src/domain/page-card";
import type { SavePlan } from "../../src/domain/canvas";

const COVER = "C".repeat(22);
const card = (id: string, customData: Record<string, unknown>) => ({
  input: { id, kind: "page" as const, text: "whatever", data: { type: "embeddable", x: 1, link: "https://example.com/", customData: { kind: "page", ...customData } } },
  version: 1,
});
const sticky = { input: { id: "n1", kind: "sticky" as const, text: "便利貼", data: { x: 0 } }, version: 1 };
const plan = (...upserts: SavePlan["upserts"]): SavePlan =>
  ({ upserts, deletes: [], conflicts: [], versions: Object.fromEntries(upserts.map((u) => [u.input.id, u.version])) });

describe("planPageCards", () => {
  it("writes a page card as its page, name and cover: the name its text, its link a card's, anything else dropped", () => {
    const out = planPageCards(plan(card("p1", { page: "pg1", title: " [[x|y]] ", cover: COVER, script: "x" }), sticky), undefined);
    expect(out.upserts).toEqual([
      {
        input: {
          id: "p1", kind: "page", text: "[​[x|y]]",
          data: { type: "embeddable", x: 1, link: "thinkspace://card/p1", customData: { kind: "page", page: "pg1", title: "[[x|y]]", cover: COVER } },
        },
        version: 1,
      },
      sticky,
    ]);
    expect(out.conflicts).toEqual([]);
  });

  it("refuses a cover that is no image id; null is no cover", () => {
    expect(planPageCards(plan(card("p1", { page: "pg1", title: "t", cover: "../../etc" })), undefined).upserts).toEqual([]);
    const out = planPageCards(plan(card("p1", { page: "pg1", title: "t", cover: null })), undefined);
    expect((out.upserts[0]!.input.data as any).customData).toEqual({ kind: "page", page: "pg1", title: "t" });
  });

  it("refuses a page card naming no page, or a bad one, or a bad cover; the whole save when atomic", () => {
    const out = planPageCards(plan(card("p1", {}), card("p2", { page: "bad id!" }), card("p3", { page: "pg1", cover: "typo" }), sticky), undefined);
    expect(out.upserts).toEqual([sticky]);
    expect(out.conflicts).toEqual([{ id: "p1", version: 0, deleted: true }, { id: "p2", version: 0, deleted: true }, { id: "p3", version: 0, deleted: true }]);
    expect(out.versions).toEqual({ n1: 1 });
    const atomic = planPageCards(plan(card("p1", {}), sticky), true);
    expect([atomic.upserts, atomic.versions]).toEqual([[], {}]);
  });

  it("leaves a save with no page card as it is", () => {
    const p = plan(sticky);
    expect(planPageCards(p, undefined)).toBe(p);
  });
});
