import { describe, expect, it } from "vitest";
import { articleExcerpt, colorsAsText, mentionsAsNames, pdfBody, reachesMedia, withoutOutsideMedia } from "../src";

/** ms; the best of two, so a busy machine does not count: anything worse than linear takes many seconds here */
function time(run: () => unknown) {
  let best = Infinity;
  for (let i = 0; i < 2; i++) {
    const start = performance.now();
    run();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

// a clipped page or an uploaded PDF is read on the server's main thread: nothing in it may hold the site up
describe("text from elsewhere is read in linear time", () => {
  it.each([
    ["colours never closed", () => colorsAsText("{{red|".repeat(40_000))],
    ["colours never closed, in a table", () => colorsAsText("{{red\\|a ".repeat(40_000))],
    ["backgrounds never closed", () => colorsAsText("=={yellow}".repeat(40_000))],
    ["mentions never closed", () => mentionsAsNames("[[a|".repeat(80_000))],
    ["mentions closed by half", () => mentionsAsNames("[[a|[b [c ".repeat(40_000))],
    ["a long run of spaces in a PDF", () => pdfBody([`a${" ".repeat(300_000)}b`])],
    ["an article's excerpt", () => articleExcerpt({ body: "{{red|[[a|".repeat(30_000) })],
    ...["![", "![a](", "![a](((", "![a](()", "![a[b", "![a\\", "`a ", "``a`", "<b ", "<b \"", "[a]:", "```\n"].map((bit): [string, () => unknown] =>
      [`outside media: ${JSON.stringify(bit)} over and over`, () => { const s = bit.repeat(10_000); withoutOutsideMedia(s); withoutOutsideMedia(s, { was: s, before: `${s}\n\n` }); reachesMedia(s, `${s}x`, s.length); }]),
  ])("%s", (_name, run) => {
    expect(time(run)).toBeLessThan(500);
  });

  it("reads a marker inside one never closed", () => {
    expect(mentionsAsNames("[[a|x [[b|名字]] y [[c|有 [單] 括號")).toBe("[[a|x 名字 y [[c|有 [單] 括號");
    expect(mentionsAsNames("[[c|有 [單 括號]]")).toBe("有 [單 括號");
    expect(colorsAsText("{{red|x {{blue|藍}} y")).toBe("{{red|x 藍 y");
  });

  it("shows what is written with a backslash as it is written, in an excerpt too", () => {
    expect(articleExcerpt({ body: "寫 [\\[abc|顯示]] 與 {\\{red|字}} 是語法" })).toBe("寫 [[abc|顯示]] 與 {{red|字}} 是語法");
  });
});
