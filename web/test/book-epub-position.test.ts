import { describe, it, expect } from "vitest";
import { collapse, compare } from "foliate-js/epubcfi.js";
import { chapterPage, epubToc, pageLabel, firstMatchFrom, pageShows, startCfi, stepMatch, tapSide, wheelTurn, type WheelState } from "../src/books/epub-position";

describe("startCfi", () => {
  const read = { progress: { locator: { kind: "epub" as const, cfi: "epubcfi(/6/8!/4/2/1:0)" }, fraction: 0.3 } };

  it("opens at a passage asked for, else where the book was left, else at its start", () => {
    expect(startCfi(read, { kind: "epub", cfi: "epubcfi(/6/4!/4/10/1:3)" })).toBe("epubcfi(/6/4!/4/10/1:3)");
    expect(startCfi(read)).toBe("epubcfi(/6/8!/4/2/1:0)");
    expect(startCfi({})).toBeUndefined();
  });

  it("ignores a place that is not an EPUB's", () => {
    expect(startCfi({ progress: { locator: { kind: "pdf", page: 3 }, fraction: 0.1 } })).toBeUndefined();
    expect(startCfi(read, { kind: "pdf", page: 2 })).toBe("epubcfi(/6/8!/4/2/1:0)");
  });
});

describe("epubToc", () => {
  it("takes the book's own contents, nested, with a word for an entry without one", () => {
    expect(epubToc([
      { label: " 第一章 ", href: "ch1.xhtml", subitems: [{ label: "一之一", href: "ch1.xhtml#s1" }] },
      { label: "", href: "ch2.xhtml", subitems: null },
    ])).toEqual([
      { label: "第一章", target: "ch1.xhtml", children: [{ label: "一之一", target: "ch1.xhtml#s1", children: [] }] },
      { label: "（沒有標題）", target: "ch2.xhtml", children: [] },
    ]);
  });
});

describe("tapSide", () => {
  it("parts the page in thirds", () => {
    expect(tapSide(10, 0, 300)).toBe("left");
    expect(tapSide(150, 0, 300)).toBe("middle");
    expect(tapSide(290, 0, 300)).toBe("right");
    expect(tapSide(110, 100, 300)).toBe("left");
  });
});

describe("wheelTurn", () => {
  const start: WheelState = { at: -Infinity, turned: false };

  it("turns one page for one move of the wheel or trackpad, however many events it makes", () => {
    let s = start;
    const turns: (string | null)[] = [];
    for (const [dy, at] of [[4, 0], [30, 16], [60, 32], [40, 48], [10, 64]] as const) {
      const r = wheelTurn(s, 0, dy, at);
      turns.push(r.turn);
      s = r.state;
    }
    expect(turns).toEqual([null, "next", null, null, null]);
    // a pause, then another move
    expect(wheelTurn(s, 0, -50, 600).turn).toBe("prev");
  });

  it("goes by the larger way of a move: sideways turns to that side", () => {
    expect(wheelTurn(start, 40, 5, 0).turn).toBe("right");
    expect(wheelTurn(start, -40, 5, 0).turn).toBe("left");
  });
});

describe("firstMatchFrom / stepMatch", () => {
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

  it("starts at the first match from where the reader is, else the first of the book", () => {
    expect(firstMatchFrom(["a", "c", "e"], "b", compare)).toBe(1);
    expect(firstMatchFrom(["a", "c", "e"], "c", compare)).toBe(1);
    expect(firstMatchFrom(["a", "c", "e"], "f", compare)).toBe(-1);
    expect(firstMatchFrom(["a", "c"], undefined, compare)).toBe(0);
  });

  it("goes round from the last match to the first, and back", () => {
    expect(stepMatch(0, 3, false)).toBe(1);
    expect(stepMatch(2, 3, false)).toBe(0);
    expect(stepMatch(0, 3, true)).toBe(2);
    expect(stepMatch(-1, 3, false)).toBe(0);
    expect(stepMatch(-1, 3, true)).toBe(2);
    expect(stepMatch(0, 0, false)).toBe(-1);
  });
});

describe("pageShows", () => {
  const cfis = { compare, collapse };
  // a page of chapter 2, from its 2nd paragraph to part of its 5th
  const page = "epubcfi(/6/6!/4,/4/1:0,/10/1:20)";

  it("is true while the page shows where a passage starts", () => {
    expect(pageShows(page, "epubcfi(/6/6!/4,/6/1:0,/8/1:5)", cfis)).toBe(true);
    expect(pageShows(page, "epubcfi(/6/6!/4,/4/1:0,/12/1:5)", cfis)).toBe(true);
    expect(pageShows(page, "epubcfi(/6/6!/4/10/1:3)", cfis)).toBe(true);
  });

  it("is false on another page: before it, after it, or in another chapter", () => {
    expect(pageShows(page, "epubcfi(/6/6!/4,/2/1:0,/2/1:9)", cfis)).toBe(false);
    expect(pageShows(page, "epubcfi(/6/6!/4,/12/1:0,/14/1:9)", cfis)).toBe(false);
    expect(pageShows(page, "epubcfi(/6/8!/4,/6/1:0,/8/1:5)", cfis)).toBe(false);
    expect(pageShows(page, "epubcfi(/6/4!/4,/6/1:0,/8/1:5)", cfis)).toBe(false);
  });

  it("is false for what is not a place in the book", () => {
    expect(pageShows(page, "not a cfi", cfis)).toBe(false);
    expect(pageShows("", "epubcfi(/6/6!/4/10/1:3)", cfis)).toBe(false);
  });
});

describe("chapterPage", () => {
  // foliate-js's paginator lays a chapter out with a blank page before and after its text: pages counts them
  it("is the screen of the chapter's text in view, of how many", () => {
    expect(chapterPage(1, 14)).toEqual({ current: 1, total: 12 });
    expect(chapterPage(5, 14)).toEqual({ current: 5, total: 12 });
    expect(chapterPage(12, 14)).toEqual({ current: 12, total: 12 });
  });

  it("keeps within the text when the view is on a blank page at an end", () => {
    expect(chapterPage(0, 14)).toEqual({ current: 1, total: 12 });
    expect(chapterPage(13, 14)).toEqual({ current: 12, total: 12 });
  });

  it("is nothing while the chapter is not laid out yet", () => {
    expect(chapterPage(0, 0)).toBeUndefined();
    expect(chapterPage(1, 2)).toBeUndefined();
    expect(chapterPage(Number.NaN, 14)).toBeUndefined();
  });
});

describe("pageLabel", () => {
  it("is the page of the chapter", () => {
    expect(pageLabel(3, 14)).toBe("本章 3／12");
  });

  it("is nothing while there is no page to tell", () => {
    expect(pageLabel(0, 0)).toBeUndefined();
  });
});
