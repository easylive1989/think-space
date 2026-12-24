import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createGroqSpeech } from "../src/infrastructure/ai/groq-speech";
import { FAKE_GROQ_BUSY_KEY, FAKE_GROQ_KEY, startFakeGroq } from "../../web/e2e/fake-groq";

let fake: Awaited<ReturnType<typeof startFakeGroq>>;
beforeAll(async () => { fake = await startFakeGroq(); });
afterAll(() => fake.close());

const settings = (apiKey: string) => ({ apiKey, model: "whisper-large-v3" as const });
const piece = { bytes: new Uint8Array(1234), name: "part-1.mp3", type: "audio/mpeg" };

describe("speech to text with Groq", () => {
  it("checks a key", async () => {
    const groq = createGroqSpeech({ baseURL: fake.url });
    await expect(groq.check(settings(FAKE_GROQ_KEY))).resolves.toBeUndefined();
    await expect(groq.check(settings("gsk_wrong"))).rejects.toMatchObject({ reason: "invalid_key" });
  });

  it("sends the audio for timed segments, and reads them back", async () => {
    const groq = createGroqSpeech({ baseURL: fake.url });
    const segments = await groq.transcribe(piece, settings(FAKE_GROQ_KEY), new AbortController().signal);
    expect(segments).toEqual([
      { start: 0, end: 4.5, text: "Piece of 1234 bytes starts." },
      { start: 10, end: 14, text: "And it goes on." },
    ]);
    expect(fake.requests.at(-1)).toEqual({
      model: "whisper-large-v3", name: "part-1.mp3", type: "audio/mpeg", bytes: 1234, format: "verbose_json", granularities: ["segment"],
    });
  });

  it("tells a bad key, a busy service (and how long to wait) and an aborted request apart", async () => {
    const groq = createGroqSpeech({ baseURL: fake.url });
    const signal = new AbortController().signal;
    await expect(groq.transcribe(piece, settings("gsk_wrong"), signal)).rejects.toMatchObject({ reason: "invalid_key" });
    await expect(groq.transcribe(piece, settings(FAKE_GROQ_BUSY_KEY), signal)).rejects.toMatchObject({ reason: "rate_limited", retryAfterMs: 1000 });
    const stop = new AbortController();
    stop.abort(new Error("stopped"));
    await expect(groq.transcribe(piece, settings(FAKE_GROQ_KEY), stop.signal)).rejects.toThrow("stopped");
  });

  it("says what the service answered when it fails otherwise, for the server's log", async () => {
    const odd = await startFakeGroq({ status: () => 413 });
    try {
      const failed = createGroqSpeech({ baseURL: odd.url }).transcribe(piece, settings(FAKE_GROQ_KEY), new AbortController().signal);
      await expect(failed).rejects.toMatchObject({ reason: "error", message: "Groq HTTP 413: Request Entity Too Large", transient: false });
    } finally {
      await odd.close();
    }
  });

  it("takes a server error or no answer for a passing trouble, worth trying again", async () => {
    const down = await startFakeGroq({ status: () => 503 });
    try {
      const failed = createGroqSpeech({ baseURL: down.url }).transcribe(piece, settings(FAKE_GROQ_KEY), new AbortController().signal);
      await expect(failed).rejects.toMatchObject({ reason: "error", transient: true });
    } finally {
      await down.close();
    }
    const gone = createGroqSpeech({ baseURL: down.url }).transcribe(piece, settings(FAKE_GROQ_KEY), new AbortController().signal);
    await expect(gone).rejects.toMatchObject({ reason: "error", transient: true });
  });

  it("drops segments it cannot read", async () => {
    const odd = await startFakeGroq({ answer: () => ({ segments: [{ start: "x", text: "a" }, { start: 1, text: "  " }, { start: 2, text: "ok" }] }) });
    try {
      const out = await createGroqSpeech({ baseURL: odd.url }).transcribe(piece, settings(FAKE_GROQ_KEY), new AbortController().signal);
      expect(out).toEqual([{ start: 2, end: 2, text: "ok" }]);
    } finally {
      await odd.close();
    }
  });
});
