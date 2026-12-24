import { describe, expect, it } from "vitest";
import { changedWords, decideRest, pickOf, reviewOf, undecided } from "../src/ai/proposal-review";

describe("an article's proposal, place by place", () => {
  const before = { title: "標準誤差", body: "第一段。\n\n第二段。\n\n要刪的。\n\n最後。" };
  const after = { title: "標準誤差：民調", body: "第一段。\n\n第二段改了。\n\n最後。\n\n新加的。" };

  it("lists the title first, then the body's places between what stays", () => {
    const r = reviewOf(before, after);
    expect(r.title).toEqual({ key: "title", kind: "chg", old: "標準誤差", new: "標準誤差：民調" });
    expect(r.places.map((p) => [p.key, p.kind])).toEqual([["title", "chg"], ["h0", "chg"], ["h1", "add"]]);
    expect(r.parts).toEqual([
      { same: "第一段。" },
      { place: { key: "h0", kind: "chg", old: "第二段。\n\n要刪的。", new: "第二段改了。", hunk: 0 } },
      { same: "最後。" },
      { place: { key: "h1", kind: "add", old: "", new: "新加的。", hunk: 1 } },
    ]);
    expect(reviewOf(before, { title: "標準誤差 ", body: "第一段。\n\n第二段。\n\n最後。" }).places).toEqual([
      { key: "h0", kind: "del", old: "要刪的。", new: "", hunk: 0 },
    ]);
  });

  it("knows what is left to decide, and what was taken", () => {
    const { places } = reviewOf(before, after);
    expect(undecided(places, { title: "no" }).map((p) => p.key)).toEqual(["h0", "h1"]);
    expect(pickOf(places, { title: "no", h0: "yes", h1: "yes" })).toEqual({ title: false, hunks: [0, 1], taken: 2 });
    expect(pickOf(places, { title: "yes", h1: "no" })).toEqual({ title: true, hunks: [], taken: 1 });
    expect(decideRest(places, { title: "no" }, "yes")).toEqual({ title: "no", h0: "yes", h1: "yes" });
  });
});

describe("the words that changed inside a place", () => {
  const cut = (text: string, spans: [number, number][]) => spans.map(([a, b]) => text.slice(a, b));

  it("finds them in Chinese and in English", () => {
    const old = "樣本平均數的分佈會變成常態分佈，它的標準差就是標準誤差。";
    const next = "樣本平均數的分佈會趨近常態分佈，它的標準差叫做標準誤差，用來衡量誤差。";
    const d = changedWords(old, next);
    expect(cut(old, d.removed)).toEqual(["變成", "就是"]);
    expect(cut(next, d.added)).toEqual(["趨近", "叫做", "誤差，用來衡量"]);
    const e = changedWords("The quick brown fox jumps.", "The quick red fox jumps high.");
    expect(cut("The quick brown fox jumps.", e.removed)).toEqual(["brown"]);
    expect(cut("The quick red fox jumps high.", e.added)).toEqual(["red", " high"]);
  });

  it("says nothing of a paragraph that was rewritten, or when a side is empty", () => {
    expect(changedWords("今天天氣很好，我們去散步。", "Completely different words here.")).toEqual({ removed: [], added: [] });
    expect(changedWords("", "新的")).toEqual({ removed: [], added: [] });
  });
});
