import { describe, it, expect } from "vitest";
import { estimateTranslationCost } from "../src";

describe("translation settings", () => {
  it("estimates the cost of an article roughly, dearer for a dearer model", () => {
    const chars = 30_000;
    const haiku = estimateTranslationCost(chars, "claude-haiku-5-5");
    const sonnet = estimateTranslationCost(chars, "claude-sonnet-5-5");
    const opus = estimateTranslationCost(chars, "claude-opus-5-5");
    expect(haiku).toBeLessThan(sonnet);
    expect(sonnet).toBeLessThan(opus);
    expect(sonnet).toBeGreaterThan(0.05);
    expect(sonnet).toBeLessThan(2);
    expect(estimateTranslationCost(chars, "gpt-6-luna")!).toBeLessThan(estimateTranslationCost(chars, "gpt-6-astra")!);
    // a model not offered: no estimate
    expect(estimateTranslationCost(chars, "gemini-3.8-flash")).toBeNull();
  });
});
