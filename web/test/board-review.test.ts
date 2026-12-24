import { describe, expect, it } from "vitest";
import { loopItemsOf, type ElementInput } from "@think/shared";
import { reopened, reviewCss, reviewItems, reviewSteps } from "../src/diagram/board-review";

const node = (id: string, text = id): ElementInput => ({ id, kind: "node", text, data: { type: "loop", order: "a0" } });
const link = (id: string, from: string, to: string): ElementInput => ({ id, kind: "link", text: "", data: { type: "loop", from, to, order: "a0", sign: "+" } });
const local = (e: ElementInput) => ({ ...loopItemsOf([{ ...e, spaceId: "s", version: 3, updatedAt: 0 }])[0]!, v: 3 });

describe("a board proposal looked at on the diagram", () => {
  const proposal = {
    before: { a: node("a", "舊"), gone: node("gone"), n: null, l: null },
    after: { a: node("a", "新"), gone: null, n: node("n"), l: link("l", "n", "a") },
  };

  it("draws the diagram as proposed, what it deletes still there", () => {
    const items = reviewItems([local(node("a", "舊")), local(node("gone")), local(node("other")), { ...local(node("dead")), deleted: true }], proposal, loopItemsOf);
    expect(items.map((i) => [i.id, i.text, i.v])).toEqual([["a", "新", 3], ["gone", "gone", 3], ["other", "other", 3], ["n", "n", 0], ["l", "", 0]]);
  });

  it("steps through the changes, those left out with what cannot be without them", () => {
    expect(reviewSteps(proposal, []).map((s) => [s.id, s.change, s.declined])).toEqual([
      ["n", "added", false], ["l", "added", false], ["a", "changed", false], ["gone", "removed", false],
    ]);
    expect(reviewSteps(proposal, ["n"]).filter((s) => s.declined).map((s) => s.id)).toEqual(["n", "l"]);
  });

  it("takes back what made a change left out", () => {
    expect(reopened(proposal, ["n", "gone"], "l")).toEqual(["gone"]);
    expect(reopened(proposal, ["n", "gone"], "gone")).toEqual(["n"]);
  });

  it("marks each change with a colour and a sign, and never writes an id it cannot trust into the style sheet", () => {
    const css = reviewCss(reviewSteps(proposal, ["gone"]), "n");
    expect(css).toContain('[data-node="n"]');
    expect(css).toContain('content: "+"');
    expect(css).toContain('content: "−"');
    expect(css).toContain("opacity: 0.4");
    expect(reviewCss([{ id: 'x"] {} body', change: "added", kind: "node", label: "", declined: false }], null)).toBe("");
  });
});
