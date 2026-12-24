import { describe, expect, it } from "vitest";
import { offersTranslation, waitsForTranscript } from "../src/reader/translation-offer";

describe("offersTranslation", () => {
  it("offers an article never translated", () => {
    expect(offersTranslation({ audio: false, transcript: false })).toBe(true);
  });
  it("waits for an episode's transcript", () => {
    const episode = { audio: true, transcript: false };
    expect(offersTranslation(episode)).toBe(false);
    expect(waitsForTranscript(episode)).toBe(true);
    expect(offersTranslation({ ...episode, transcript: true })).toBe(true);
    expect(waitsForTranscript({ ...episode, transcript: true })).toBe(false);
  });
  it("lets the description alone be translated once making the transcript failed", () => {
    expect(offersTranslation({ audio: true, transcript: false, transcriptFailed: true })).toBe(true);
    expect(waitsForTranscript({ audio: true, transcript: false, transcriptFailed: true })).toBe(false);
  });
  it("does not offer it again once translated, unless the text changed since or the run failed", () => {
    expect(offersTranslation({ audio: false, transcript: false, translatedAt: 10, updatedAt: 10 })).toBe(false);
    expect(offersTranslation({ audio: false, transcript: false, translatedAt: 10 })).toBe(false);
    expect(offersTranslation({ audio: true, transcript: true, translatedAt: 10, updatedAt: 20 })).toBe(true);
    expect(offersTranslation({ audio: false, transcript: false, translatedAt: 10, updatedAt: 10, failed: true })).toBe(true);
  });
});
