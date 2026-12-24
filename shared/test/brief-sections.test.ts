import { describe, it, expect } from "vitest";
import { gistAnchor, gistBlocks, gistWords, placeGists, wantsGists } from "../src/brief-sections";

const transcript = ["## Transcript", ...Array.from({ length: 30 }, (_, i) => `**${i}:00** · 第 ${i} 分鐘說的話，${"很多字".repeat(20)}`)].join("\n\n");

describe("逐段大意's blocks", () => {
  it("reads an article's blocks, a transcript's with when they start", () => {
    const blocks = gistBlocks(transcript);
    expect(blocks[0]).toEqual({ text: "## Transcript", words: "Transcript" });
    expect(blocks[2]).toMatchObject({ at: "1:00", words: expect.stringMatching(/^1:00 · 第 1 分鐘/) });
  });

  it("wants gists only of a long markdown article", () => {
    expect(wantsGists(transcript)).toBe(true);
    expect(wantsGists("短短的\n\n一篇\n\n文章\n\n而已")).toBe(false);
    expect(wantsGists("x".repeat(5000))).toBe(false);
    expect(wantsGists(transcript, "html")).toBe(false);
  });

  it("finds each part again by its first words, in order, and not those gone", () => {
    const blocks = gistBlocks(transcript);
    const anchors = [gistAnchor(blocks[1]!), gistAnchor(blocks[10]!), "不在文章裡的字", gistAnchor(blocks[20]!)].map((anchor) => ({ anchor }));
    // the page as drawn: its elements' words, spaced as a browser would
    const drawn = blocks.map((b) => b.words.replace(/·/g, " · "));
    expect(placeGists(anchors, drawn)).toEqual([1, 10, -1, 20]);
    expect(gistWords(" a　b\n")).toBe("ab");
  });
});
