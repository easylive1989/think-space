import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createOpenAiSpeech } from "../src/infrastructure/ai/openai-speech";
import { FAKE_OPENAI_BUSY_KEY, FAKE_OPENAI_KEY, FAKE_OPENAI_NO_QUOTA_KEY, startFakeOpenAi } from "../../web/e2e/fake-openai";

let fake: Awaited<ReturnType<typeof startFakeOpenAi>>;
beforeAll(async () => { fake = await startFakeOpenAi(); });
afterAll(() => fake.close());

const settings = (apiKey: string) => ({ apiKey, model: "whisper-1" as const });
const piece = { bytes: new Uint8Array(2345), name: "part-1.mp3", type: "audio/mpeg" };

describe("speech to text with OpenAI Whisper", () => {
  it("checks a key", async () => {
    const openai = createOpenAiSpeech({ baseURL: fake.url });
    await expect(openai.check(settings(FAKE_OPENAI_KEY))).resolves.toBeUndefined();
    await expect(openai.check(settings("sk-wrong"))).rejects.toMatchObject({ reason: "invalid_key" });
  });

  it("sends the audio to whisper-1 for timed segments, and reads them back", async () => {
    const openai = createOpenAiSpeech({ baseURL: fake.url });
    const segments = await openai.transcribe(piece, settings(FAKE_OPENAI_KEY), new AbortController().signal);
    expect(segments).toEqual([
      { start: 0, end: 4.5, text: "Piece of 2345 bytes starts." },
      { start: 10, end: 14, text: "And it goes on." },
    ]);
    expect(fake.speech.at(-1)).toEqual({
      model: "whisper-1", name: "part-1.mp3", type: "audio/mpeg", bytes: 2345, format: "verbose_json", granularities: ["segment"],
    });
  });

  it("tells a bad key, a busy service, a spent quota and an aborted request apart", async () => {
    const openai = createOpenAiSpeech({ baseURL: fake.url });
    const signal = new AbortController().signal;
    await expect(openai.transcribe(piece, settings("sk-wrong"), signal)).rejects.toMatchObject({ reason: "invalid_key" });
    await expect(openai.transcribe(piece, settings(FAKE_OPENAI_BUSY_KEY), signal)).rejects.toMatchObject({ reason: "rate_limited" });
    // insufficient_quota is a 429 too, but waiting does not help: the account needs paying for
    await expect(openai.transcribe(piece, settings(FAKE_OPENAI_NO_QUOTA_KEY), signal)).rejects.toMatchObject({ reason: "no_quota" });
    const stop = new AbortController();
    stop.abort(new Error("stopped"));
    await expect(openai.transcribe(piece, settings(FAKE_OPENAI_KEY), stop.signal)).rejects.toThrow("stopped");
  });
});
