import { describe, expect, it } from "vitest";
import { readingSeconds, wasRead } from "../../src/domain/reading";

const article = (body: string) => ({ kind: "article" as const, paged: false as const, body });
const pdf = { kind: "article" as const, paged: true as const };

describe("readingSeconds", () => {
  it("counts Chinese by the character and other languages by the word", () => {
    expect(readingSeconds("字".repeat(500))).toBeCloseTo(60);
    expect(readingSeconds("word ".repeat(230))).toBeCloseTo(60);
    expect(readingSeconds("字".repeat(500) + " word".repeat(230))).toBeCloseTo(120);
    expect(readingSeconds("")).toBe(0);
  });
  it("takes no longer for a text made to be slow, and finds the words behind a long style sheet", () => {
    const start = performance.now();
    for (const s of ["](", "<", "<a", "[](", "https://"]) readingSeconds(s.repeat(150_000));
    expect(performance.now() - start).toBeLessThan(3000);
    expect(readingSeconds(`<style>${"p { color: red } ".repeat(20_000)}</style>${"字".repeat(500)}`)).toBeCloseTo(60);
  });
  it("leaves out marks, addresses, tags and style sheets", () => {
    expect(readingSeconds("[字](https://example.com/a-long-address/of/words)")).toBeCloseTo(readingSeconds("字"));
    expect(readingSeconds("<style>p { color: red }</style><p class=\"a b c\">字</p>")).toBeCloseTo(readingSeconds("字"));
    expect(readingSeconds("字 https://example.com/one/two")).toBeCloseTo(readingSeconds("字"));
  });
});

describe("wasRead", () => {
  it("an article: long enough for its words, and most of the way down", () => {
    // 1000 characters: two minutes, of which 48 seconds
    const a = article("字".repeat(1000));
    expect(wasRead(a, { seconds: 48, reach: 0.7 })).toBe(true);
    expect(wasRead(a, { seconds: 47, reach: 1 })).toBe(false);
    expect(wasRead(a, { seconds: 600, reach: 0.69 })).toBe(false);
    expect(wasRead(a, { seconds: 600 })).toBe(false);
  });
  it("a short article asks for ten seconds, a very long one for three minutes", () => {
    expect(wasRead(article("短"), { seconds: 9.9, reach: 1 })).toBe(false);
    expect(wasRead(article("短"), { seconds: 10, reach: 1 })).toBe(true);
    expect(wasRead(article("字".repeat(100_000)), { seconds: 179, reach: 1 })).toBe(false);
    expect(wasRead(article("字".repeat(100_000)), { seconds: 180, reach: 1 })).toBe(true);
  });
  it("a video or an audio with nothing to read: played for a share of its length, wherever it was gone on from", () => {
    expect(wasRead(article("簡介"), { seconds: 10, length: 3600 })).toBe(false);
    expect(wasRead(article("簡介"), { seconds: 180, length: 3600 })).toBe(true);
    expect(wasRead(article("簡介"), { seconds: 24, length: 60 })).toBe(true);
    expect(wasRead(article("簡介"), { seconds: 600 })).toBe(false);
  });
  it("a book: a minute, and further on than where it was opened", () => {
    expect(wasRead({ kind: "book" }, { seconds: 60, from: 0.3, reach: 0.31 })).toBe(true);
    expect(wasRead({ kind: "book" }, { seconds: 59, from: 0.3, reach: 0.31 })).toBe(false);
    expect(wasRead({ kind: "book" }, { seconds: 600, from: 0.3, reach: 0.3 })).toBe(false);
    expect(wasRead({ kind: "book" }, { seconds: 600, from: 1, reach: 1 })).toBe(false);
  });
  it("a PDF: as a book, or its end in sight (one page has nowhere further)", () => {
    expect(wasRead(pdf, { seconds: 60, from: 0, reach: 0.1 })).toBe(true);
    expect(wasRead(pdf, { seconds: 60, from: 0.5, reach: 0.5 })).toBe(false);
    expect(wasRead(pdf, { seconds: 60, from: 1, reach: 1 })).toBe(true);
    expect(wasRead(pdf, { seconds: 59, from: 1, reach: 1 })).toBe(false);
  });
  it("a board: half a minute, or changed", () => {
    expect(wasRead({ kind: "space" }, { seconds: 30 })).toBe(true);
    expect(wasRead({ kind: "space" }, { seconds: 29 })).toBe(false);
    expect(wasRead({ kind: "space" }, { seconds: 2, edited: true })).toBe(true);
  });
});
