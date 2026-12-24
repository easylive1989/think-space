import { describe, it, expect } from "vitest";
import { planArticleCards } from "../../src/domain/article-card";
import type { SavePlan } from "../../src/domain/canvas";

const article = (id: string, art: unknown, extra: Record<string, unknown> = {}) => ({
  input: { id, kind: "reading" as const, text: "whatever", data: { type: "embeddable", x: 1, link: "https://example.com/", customData: { kind: "reading", article: art, ...extra } } },
  version: 1,
});
const sticky = { input: { id: "n1", kind: "sticky" as const, text: "便利貼", data: { x: 0 } }, version: 1 };
const plan = (...upserts: SavePlan["upserts"]): SavePlan =>
  ({ upserts, deletes: [], conflicts: [], versions: Object.fromEntries(upserts.map((u) => [u.input.id, u.version])) });

describe("planArticleCards", () => {
  it("writes an article card as nothing but its article: a nameless mention of it, and its customData", () => {
    const out = planArticleCards(plan(article("c1", "a2", { title: "舊標題" }), sticky), undefined);
    expect(out.upserts).toEqual([
      { input: { id: "c1", kind: "reading", text: "[[a2|]]", data: { type: "embeddable", x: 1, link: "thinkspace://card/c1", customData: { kind: "reading", article: "a2" } } }, version: 1 },
      sticky,
    ]);
    expect(out.conflicts).toEqual([]);
  });

  it("refuses an article card with no article, or a bad id", () => {
    const out = planArticleCards(plan(article("c1", undefined), article("c2", "bad id!"), sticky), undefined, new Map([["c2", { spaceId: "s1", version: 3, deleted: false }]]));
    expect(out.upserts).toEqual([sticky]);
    expect(out.conflicts).toEqual([{ id: "c1", version: 0, deleted: true }, { id: "c2", version: 3, deleted: false }]);
    expect(out.versions).toEqual({ n1: 1 });
  });

  it("refuses the whole save when atomic", () => {
    const out = planArticleCards(plan(article("c1", 7), sticky), true);
    expect(out.upserts).toEqual([]);
    expect(out.versions).toEqual({});
    expect(out.conflicts).toEqual([{ id: "c1", version: 0, deleted: true }]);
  });

  it("leaves a save with no article card as it is", () => {
    const p = plan(sticky);
    expect(planArticleCards(p, undefined)).toBe(p);
  });
});
