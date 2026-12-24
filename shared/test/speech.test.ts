import { describe, it, expect } from "vitest";
import { SPEECH_MODELS, speechProviderOf } from "../src/speech";

describe("speech to text models", () => {
  it("are Groq's Whisper models and OpenAI's whisper-1, each with its provider", () => {
    expect(SPEECH_MODELS.map((m) => [m.id, m.provider])).toEqual([
      ["whisper-large-v3", "groq"], ["whisper-large-v3-turbo", "groq"], ["whisper-1", "openai"],
    ]);
    expect(speechProviderOf("whisper-large-v3-turbo")).toBe("groq");
    expect(speechProviderOf("whisper-1")).toBe("openai");
  });
});
