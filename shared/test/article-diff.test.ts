import { describe, expect, it } from "vitest";
import { articleBlocks, articleHunks, articlePlaces, articlePicked } from "../src/article-diff";

describe("an article's proposed changes, by blocks", () => {
  it("splits at blank lines, and keeps a fenced code block whole", () => {
    expect(articleBlocks("# 標題\n\n第一段\n接著\n\n```js\na\n\nb\n```\n\n最後\n")).toEqual(["# 標題", "第一段\n接著", "```js\na\n\nb\n```", "最後"]);
    expect(articleBlocks("")).toEqual([]);
  });

  it("finds the runs that differ: changed, added and removed", () => {
    expect(articleHunks("甲\n\n乙\n\n丙\n", "甲\n\n乙\n\n丙\n")).toEqual([]);
    expect(articleHunks("甲\n\n乙\n\n丙\n", "甲\n\n乙二\n\n丙\n")).toEqual([{ at: 1, removed: ["乙"], added: ["乙二"] }]);
    expect(articleHunks("甲\n\n乙\n\n丙\n\n丁\n", "新\n\n甲\n\n乙\n\n丁\n\n尾\n")).toEqual([
      { at: 0, removed: [], added: ["新"] }, { at: 2, removed: ["丙"], added: [] }, { at: 4, removed: [], added: ["尾"] },
    ]);
  });

  it("counts the places, the title as one", () => {
    expect(articlePlaces({ title: "筆記", body: "甲\n\n乙\n" }, { title: "筆記 ", body: "甲\n\n乙\n" })).toBe(0);
    expect(articlePlaces({ title: "筆記", body: "甲\n\n乙\n" }, { title: "新", body: "甲一\n\n乙\n\n丙\n" })).toBe(3);
  });

  it("stays quick on a long article that changed everywhere", () => {
    const a = Array.from({ length: 3000 }, (_, i) => `舊 ${i}`).join("\n\n");
    const b = Array.from({ length: 3000 }, (_, i) => `新 ${i}`).join("\n\n");
    const started = Date.now();
    expect(articleHunks(a, b)).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe("articlePicked: the article with only some of a proposal's places", () => {
  const before = { title: "舊標題", body: "第一段  \n有硬換行\n\n\n第二段\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\n第三段\n" };
  const after = { title: "新標題", body: "第一段  \n有硬換行\n\n第二段改了\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\n多一段\n\n第三段\n\n最後加的" };

  it("every place: the proposal as it is; none: the article as it was", () => {
    expect(articlePicked(before, after, { title: true, hunks: [0, 1, 2] })).toEqual(after);
    expect(articlePicked(before, after, { title: false, hunks: [] })).toEqual(before);
  });

  it("some: those places from the proposal, the rest as it was (a line's trailing spaces kept)", () => {
    const picked = articlePicked(before, after, { title: false, hunks: [1] });
    expect(picked.title).toBe("舊標題");
    expect(picked.body).toBe("第一段  \n有硬換行\n\n第二段\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\n多一段\n\n第三段\n");
    expect(articleHunks(before.body, picked.body)).toEqual([{ at: 3, removed: [], added: ["多一段"] }]);
    // what is left of the proposal after these were taken
    expect(articlePlaces(picked, after)).toBe(3);
  });

  it("the title alone", () => {
    expect(articlePicked(before, after, { title: true, hunks: [] })).toEqual({ title: "新標題", body: before.body });
  });

  it("a removed block left out, and a place that is not there ignored", () => {
    const a = { title: "t", body: "一\n\n二\n\n三" };
    const b = { title: "t", body: "一\n\n三" };
    expect(articlePicked(a, b, { title: false, hunks: [0, 7] }).body).toBe("一\n\n三");
    expect(articlePicked(a, b, { title: true, hunks: [] })).toEqual(a);
  });

  it("keeps CRLF line ends, and a longer fence with a shorter one inside it whole", () => {
    const a = { title: "t", body: "一\r\n\r\n二\r\n\r\n三\r\n" };
    const b = { title: "t", body: "一改\r\n\r\n二\r\n\r\n三改\r\n" };
    expect(articlePicked(a, b, { title: false, hunks: [1] }).body).toBe("一\r\n\r\n二\r\n\r\n三改\r\n");
    expect(articleBlocks("````md\n```js\n\nx\n```\n\n````\n\n後面")).toEqual(["````md\n```js\n\nx\n```\n\n````", "後面"]);
  });
});
