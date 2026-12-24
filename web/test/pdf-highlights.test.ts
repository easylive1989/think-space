import { describe, it, expect } from "vitest";
import { partOnNextPage, partOnStartPage } from "../src/books/pdf-highlights";
import { articleText } from "../src/highlights/article-anchor";
import { cleanPdfQuote } from "../src/books/quote";

/** a page's text layer as pdf.js draws it: a span a run of text, a line break after a line's last */
function textLayer(lines: string[][]): HTMLElement {
  const div = document.createElement("div");
  div.className = "textLayer";
  for (const runs of lines) {
    for (const run of runs) {
      const span = document.createElement("span");
      span.textContent = run;
      div.append(span);
    }
    div.append(document.createElement("br"));
  }
  return div;
}

describe("a PDF highlight on its page", () => {
  it("finds the words across the page's runs and lines, as the quote was cleaned when selected", () => {
    const layer = textLayer([["第一章　系統一"], ["系統一運作快", "速、自動，"], ["幾乎不費力。"], ["12"]]);
    const selected = "系統一運作快速、自動，\n幾乎不 費 力";
    const page = articleText(layer);
    const part = partOnStartPage(page.text, cleanPdfQuote(selected), 0.3)!;
    expect(part.rest).toBe("");
    expect(page.range(part.start, part.end).toString()).toBe("系統一運作快速、自動，幾乎不費力");
  });

  it("takes the place nearest where it was selected, of words the page has twice", () => {
    const text = "系統一很快。".repeat(10);
    expect(partOnStartPage(text, "系統一很快", 0)!.start).toBe(0);
    expect(partOnStartPage(text, "系統一很快", 0.6)!.start).toBe(36);
    expect(partOnStartPage(text, "系統一很快", 1)!.start).toBe(54);
  });

  it("splits words going on to the next page: the start up to the page's end, the rest at the top of the next", () => {
    const first = `${"前文".repeat(50)}系統一運作快速12`;
    const next = `第一章系統一自動幾乎不費力。${"後文".repeat(50)}`;
    const start = partOnStartPage(first, "系統一運作快速自動幾乎不費力")!;
    expect(first.slice(start.start, start.end)).toBe("系統一運作快速");
    expect(start.rest).toBe("自動幾乎不費力");
    const rest = partOnNextPage(next, start.rest)!;
    expect(next.slice(rest.start, rest.end)).toBe("自動幾乎不費力");
    expect(rest.rest).toBe("");
  });

  it("takes no word or two at a page's end, or the top of the next, for the start or the rest of the words", () => {
    // words that are not on the page, whose first character happens to end it
    expect(partOnStartPage(`${"前文".repeat(30)}的`, "的確如此，系統一很快")).toBeNull();
    expect(partOnStartPage(`${"前文".repeat(30)}的確如`, "的確如此，系統一很快")).toBeNull();
    expect(partOnStartPage(`${"前文".repeat(30)}的確如此`, "的確如此，系統一很快")).toEqual({ start: 60, end: 64, rest: "，系統一很快" });
    // the rest: as much of it as there is, or the first characters of it at least
    expect(partOnNextPage("系統下一頁", "系統一很快")).toBeNull();
    expect(partOnNextPage("系統一很下一頁", "系統一很快")).toEqual({ start: 0, end: 4, rest: "快" });
    expect(partOnNextPage("快。下一頁", "快")).toEqual({ start: 0, end: 1, rest: "" });
  });

  it("finds nothing where the page does not have the words, or only a start of them away from its end", () => {
    expect(partOnStartPage("完全不同的一頁", "系統一")).toBeNull();
    expect(partOnStartPage(`系統一運作${"後文".repeat(60)}`, "系統一運作快速")).toBeNull();
    expect(partOnStartPage("任何字", " \n")).toBeNull();
    expect(partOnNextPage(`${"前文".repeat(60)}自動`, "自動幾乎")).toBeNull();
    expect(partOnNextPage("別的字", "自動")).toBeNull();
  });
});
