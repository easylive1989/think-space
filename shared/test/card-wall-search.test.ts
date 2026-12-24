import { describe, it, expect } from "vitest";
import { cardSearchWords, cardTextMatches, CARD_SEARCH_MAX } from "../src/card-wall";

describe("card wall search", () => {
  it("splits a search into words, folded, none when blank", () => {
    expect(cardSearchWords("  Ｆａｓｔ  思考 ")).toEqual(["fast", "思考"]);
    expect(cardSearchWords(" \t ")).toEqual([]);
    expect(CARD_SEARCH_MAX).toBeGreaterThanOrEqual(100);
  });

  it("matches when every word is in the text as it shows", () => {
    expect(cardTextMatches("Thinking, Fast and Slow", cardSearchWords("fast SLOW"))).toBe(true);
    expect(cardTextMatches("Thinking, Fast", cardSearchWords("fast slow"))).toBe(false);
    expect(cardTextMatches("任何字", [])).toBe(true);
  });

  it("looks at a mention's name and a coloured word's text, not the marks around them", () => {
    const text = "見 [[abc123XYZ|快思慢想 p.12]] 的 {{red|重點}}";
    expect(cardTextMatches(text, cardSearchWords("快思慢想 重點"))).toBe(true);
    expect(cardTextMatches(text, cardSearchWords("abc123xyz"))).toBe(false);
    expect(cardTextMatches(text, cardSearchWords("red"))).toBe(false);
    expect(cardTextMatches(text, cardSearchWords("[["))).toBe(false);
  });
});
