import { describe, it, expect } from "vitest";
import { routedSpeech } from "../src/application/speech-to-text";
import { FakeSpeech } from "./fakes/fake-speech";

describe("speech to text by the chosen model's provider", () => {
  it("sends Groq's models to Groq and whisper-1 to OpenAI", async () => {
    const groq = new FakeSpeech();
    const openai = new FakeSpeech();
    openai.validKeys = new Set(["sk-proj-good-1234"]);
    const speech = routedSpeech({ groq, openai });
    const piece = { bytes: new Uint8Array(3), name: "part-1.mp3", type: "audio/mpeg" };
    const signal = new AbortController().signal;
    await speech.transcribe(piece, { apiKey: "gsk_good_0000000001", model: "whisper-large-v3" }, signal);
    await speech.transcribe(piece, { apiKey: "sk-proj-good-1234", model: "whisper-1" }, signal);
    await speech.check({ apiKey: "sk-proj-good-1234", model: "whisper-1" });
    expect(groq.calls.map((c) => c.settings.model)).toEqual(["whisper-large-v3"]);
    expect(openai.calls.map((c) => c.settings.model)).toEqual(["whisper-1"]);
  });
});
