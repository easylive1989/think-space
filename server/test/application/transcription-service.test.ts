import { describe, it, expect, beforeEach, vi } from "vitest";
import type { RequestKeys } from "@think/shared";
import { openDb } from "../../src/db/open";
import { createServices, type Services } from "../../src/services";
import type { DomainError } from "../../src/domain/errors";
import { AudioError, type AudioSource } from "../../src/application/audio-source";
import { SpeechError } from "../../src/application/speech-to-text";
import { FakeSpeech } from "../fakes/fake-speech";
import { FakeOrganizer } from "../fakes/fake-organizer";
import { FakeTranslator } from "../fakes/fake-translator";
import { createTranscriptionLine } from "../../src/application/transcription-service";

const GROQ = "gsk_good_0000000001";
const CLAUDE = "sk-ant-good-1234";
const OPENAI = "sk-proj-good-1234";
const AUDIO = "https://cdn.example/ep.mp3";

let t: number; let db: ReturnType<typeof openDb>; let services: Services;
let speech: FakeSpeech; let organizer: FakeOrganizer;
let opened: { url: string; closed: boolean }[];
let audioFails: AudioError | null;
let pieceStarts: number[];
let slept: number[];

const audio: AudioSource = {
  async open(url, signal) {
    if (audioFails) throw audioFails;
    const o = { url, closed: false };
    opened.push(o);
    if (signal.aborted) throw signal.reason;
    return {
      pieces: pieceStarts.map((start, i) => ({ start, read: async () => ({ bytes: new Uint8Array(3), name: `part-${i + 1}.mp3`, type: "audio/mpeg" }) })),
      close: async () => { o.closed = true; },
    };
  },
};

beforeEach(() => {
  t = 1000;
  let n = 0;
  db = openDb(":memory:");
  speech = new FakeSpeech();
  organizer = new FakeOrganizer();
  opened = [];
  audioFails = null;
  pieceStarts = [0, 600];
  slept = [];
  keys = {};
  services = createServices(db, {
    now: () => t, newId: () => `a${++n}`, speech, audio, organizers: [organizer], translators: [new FakeTranslator(), new FakeTranslator("openai")],
  });
  // the service's own sleep is real; tests that wait use pieces that answer at once
});

const episode = (body = "Show notes.") => {
  const a = services.reading.createArticle({ title: "Ep. 1", body });
  db.prepare("UPDATE articles SET audio_url = ? WHERE id = ?").run(AUDIO, a.id);
  return services.reading.getArticle(a.id)!;
};
/** the keys a request brings (the owner's browser keeps them; the server has none): tests add to them as they go */
let keys: RequestKeys;
const withGroq = () => { keys.groq = GROQ; services.speechSettings.update({ model: "whisper-large-v3" }); };
const withClaude = async () => {
  keys.anthropic = CLAUDE;
  services.aiSettings.update({ provider: "anthropic", model: "claude-haiku-5-5", effort: "low" });
};
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as DomainError).code; } return null; };
const transcribed = async (id: string) => {
  services.transcriptions.start(id, keys);
  await services.transcriptions.settled(id);
  return services.reading.getArticle(id)!;
};

describe("making a podcast episode's transcript", () => {
  it("needs an episode with audio and no transcript yet, and a Groq key", async () => {
    const a = episode();
    expect(code(() => services.transcriptions.start(a.id, keys))).toBe("no_groq_key");
    await withGroq();
    expect(code(() => services.transcriptions.start("nope", keys))).toBe("article_not_found");
    const note = services.reading.createArticle({ title: "筆記", body: "x" });
    expect(code(() => services.transcriptions.start(note.id, keys))).toBe("no_audio");
    const done = episode("notes\n\n## Transcript\n\n**0:00** · hi");
    expect(code(() => services.transcriptions.start(done.id, keys))).toBe("has_transcript");
  });

  it("hears every piece of the audio, each at its own time, and keeps it as heard without a Claude key", async () => {
    await withGroq();
    const a = episode();
    const after = await transcribed(a.id);
    expect(opened).toEqual([{ url: AUDIO, closed: true }]);
    expect(speech.calls.map((c) => [c.piece.name, c.settings])).toEqual([
      ["part-1.mp3", { apiKey: GROQ, model: "whisper-large-v3" }], ["part-2.mp3", { apiKey: GROQ, model: "whisper-large-v3" }],
    ]);
    expect(after.body).toBe("Show notes.\n\n## Transcript\n\n**0:00** · part-1.mp3 starts. It goes on.\n\n**10:00** · part-2.mp3 starts. It goes on.\n");
    expect(after.version).toBe(a.version + 1);
    expect(organizer.organizeCalls).toEqual([]);
    expect(services.transcriptions.progress(a.id)).toEqual({ state: "idle" });
    // written like any edit: searchable
    expect(db.prepare<[string], string>("SELECT norm FROM search_docs WHERE element_id = ?").pluck().get(a.id)).toMatch(/goes on/);
  });

  it("has Claude make paragraphs, with the episode's notes to go by, not telling who speaks", async () => {
    await withGroq();
    await withClaude();
    const a = episode("Dave talks with Pat.");
    const after = await transcribed(a.id);
    expect(organizer.organizeCalls[0]!.episode).toEqual({ title: "Ep. 1", notes: "Dave talks with Pat." });
    expect(organizer.organizeCalls[0]!.lines).toBe("[0.0] part-1.mp3 starts.\n[10.0] It goes on.\n[600.0] part-2.mp3 starts.\n[610.0] It goes on.");
    expect(after.body).toContain("## Transcript\n\n**0:00** · part-1.mp3 starts.\n\n**0:10** · It goes on.\n\n**10:00** · part-2.mp3 starts.");
  });

  it("keeps a run as heard when Claude's paragraphs do not hold up twice, or Claude fails", async () => {
    await withGroq();
    await withClaude();
    organizer.answer = () => "[99.0] something else entirely";
    const a = episode();
    expect((await transcribed(a.id)).body).toContain("**0:00** · part-1.mp3 starts. It goes on.");
    expect(organizer.organizeCalls).toHaveLength(2);
    organizer.answer = () => { throw new Error("Claude HTTP 500"); };
    const b = episode();
    expect((await transcribed(b.id)).body).toContain("**10:00** · part-2.mp3 starts. It goes on.");
  });

  it("waits for another account's episode on the same line: one at a time on the whole site (多帳號 Task 6)", async () => {
    const line = createTranscriptionLine();
    const db2 = openDb(":memory:");
    const other = createServices(db2, { now: () => t, newId: () => "b1", speech, audio, transcriptionLine: line });
    services = createServices(db, { now: () => t, newId: () => "a1", speech, audio, transcriptionLine: line });
    await withGroq();
    other.speechSettings.update({ model: "whisper-large-v3" });
    speech.held = true;
    const a = episode();
    const b = other.reading.createArticle({ title: "Ep. B", body: "notes" });
    db2.prepare("UPDATE articles SET audio_url = ? WHERE id = ?").run(AUDIO, b.id);
    services.transcriptions.start(a.id, keys);
    other.transcriptions.start(b.id, { groq: GROQ });
    await new Promise((r) => setTimeout(r, 10));
    expect(services.transcriptions.progress(a.id)).toMatchObject({ state: "running" });
    expect(other.transcriptions.progress(b.id)).toEqual({ state: "queued" });
    expect(opened).toHaveLength(1);
    speech.release();
    await services.transcriptions.settled(a.id);
    await other.transcriptions.settled(b.id);
    expect(other.reading.getArticle(b.id)!.body).toContain("## Transcript");
  });

  it("gives the site's line to another account while an episode waits out its own Groq quota, and goes on after (多帳號)", async () => {
    const line = createTranscriptionLine();
    let wake!: () => void;
    const db2 = openDb(":memory:");
    const other = createServices(db2, { now: () => t, newId: () => "b1", speech, audio, transcriptionLine: line });
    services = createServices(db, {
      now: () => t, newId: () => "a1", speech, audio, transcriptionLine: line,
      transcriptionSleep: () => new Promise<void>((r) => { wake = r; }),
    });
    await withGroq();
    other.speechSettings.update({ model: "whisper-large-v3" });
    pieceStarts = [0];
    let busy = 1;
    speech.answer = (piece) => {
      if (busy-- > 0) throw new SpeechError("rate_limited", "429", 40 * 60_000);
      return [{ start: 1, end: 2, text: `${piece.name} heard.` }];
    };
    const a = episode();
    const b = other.reading.createArticle({ title: "Ep. B", body: "notes" });
    db2.prepare("UPDATE articles SET audio_url = ? WHERE id = ?").run(AUDIO, b.id);
    services.transcriptions.start(a.id, keys);
    other.transcriptions.start(b.id, { groq: GROQ });
    // A waits 40 minutes for its own key; B, whose key is fine, is done meanwhile
    await other.transcriptions.settled(b.id);
    expect(other.reading.getArticle(b.id)!.body).toContain("part-1.mp3 heard.");
    expect(services.transcriptions.progress(a.id)).toMatchObject({ state: "running", waitingUntil: t + 40 * 60_000 });
    wake();
    await services.transcriptions.settled(a.id);
    expect(services.reading.getArticle(a.id)!.body).toContain("part-1.mp3 heard.");
  });

  it("stops every episode of an account at once (it was disabled), and the line goes on to the next", async () => {
    const line = createTranscriptionLine();
    const db2 = openDb(":memory:");
    const other = createServices(db2, { now: () => t, newId: () => "b1", speech, audio, transcriptionLine: line });
    services = createServices(db, { now: () => t, newId: () => `a${Math.random()}`, speech, audio, transcriptionLine: line });
    await withGroq();
    other.speechSettings.update({ model: "whisper-large-v3" });
    speech.held = true;
    const [a, a2] = [episode(), episode()];
    const b = other.reading.createArticle({ title: "Ep. B", body: "notes" });
    db2.prepare("UPDATE articles SET audio_url = ? WHERE id = ?").run(AUDIO, b.id);
    services.transcriptions.start(a.id, keys);
    services.transcriptions.start(a2.id, keys);
    other.transcriptions.start(b.id, { groq: GROQ });
    await new Promise((r) => setTimeout(r, 10));
    services.transcriptions.cancelAll();
    expect(services.transcriptions.progress(a.id)).toEqual({ state: "idle" });
    expect(services.transcriptions.progress(a2.id)).toEqual({ state: "idle" });
    speech.release();
    await other.transcriptions.settled(b.id);
    expect(other.reading.getArticle(b.id)!.body).toContain("## Transcript");
    expect(services.reading.getArticle(a.id)!.body).not.toContain("## Transcript");
  });

  it("transcribes one episode at a time, the others waiting their turn", async () => {
    await withGroq();
    speech.held = true;
    const a = episode();
    const b = episode();
    expect(services.transcriptions.start(a.id, keys)).toMatchObject({ state: "queued" });
    expect(services.transcriptions.start(b.id, keys)).toEqual({ state: "queued" });
    await new Promise((r) => setTimeout(r, 10));
    expect(services.transcriptions.progress(a.id)).toEqual({ state: "running", step: "transcribe", done: 0, total: 2 });
    expect(services.transcriptions.progress(b.id)).toEqual({ state: "queued" });
    expect(opened).toHaveLength(1);
    // asking again changes nothing
    expect(services.transcriptions.start(a.id, keys)).toMatchObject({ state: "running" });
    speech.release();
    await services.transcriptions.settled(a.id);
    await services.transcriptions.settled(b.id);
    expect(opened.map((o) => o.closed)).toEqual([true, true]);
    expect(services.reading.getArticle(b.id)!.body).toContain("## Transcript");
  });

  it("writes after what was written meanwhile, and nothing once cancelled", async () => {
    await withGroq();
    speech.held = true;
    const a = episode();
    services.transcriptions.start(a.id, keys);
    await new Promise((r) => setTimeout(r, 10));
    services.reading.updateArticle(a.id, { base: a.version, body: "Show notes, edited." });
    speech.release();
    await services.transcriptions.settled(a.id);
    expect(services.reading.getArticle(a.id)!.body).toMatch(/^Show notes, edited\.\n\n## Transcript/);

    const b = episode();
    speech.held = true;
    services.transcriptions.start(b.id, keys);
    await new Promise((r) => setTimeout(r, 10));
    expect(services.transcriptions.cancel(b.id)).toBe(true);
    expect(services.transcriptions.cancel(b.id)).toBe(false);
    speech.release();
    await new Promise((r) => setTimeout(r, 10));
    expect(services.reading.getArticle(b.id)!.body).toBe("Show notes.");
    expect(services.transcriptions.progress(b.id)).toEqual({ state: "idle" });
    expect(opened.at(-1)!.closed).toBe(true);
  });

  it("with OpenAI Whisper chosen, sends the audio with the OpenAI key the request brought", async () => {
    await withGroq();
    await services.speechSettings.update({ model: "whisper-1" });
    const a = episode();
    expect(code(() => services.transcriptions.start(a.id, keys))).toBe("no_openai_key");
    keys.openai = OPENAI;
    speech.validKeys.add(OPENAI);
    const after = await transcribed(a.id);
    expect(speech.calls.map((c) => c.settings)).toEqual([{ apiKey: OPENAI, model: "whisper-1" }, { apiKey: OPENAI, model: "whisper-1" }]);
    expect(after.body).toContain("## Transcript");
  });

  it("names OpenAI when OpenAI fails, and stops at once when its account has no quota left", async () => {
    keys.openai = OPENAI;
    await services.speechSettings.update({ model: "whisper-1" });
    speech.validKeys.add(OPENAI);
    const a = episode();
    speech.answer = () => { throw new SpeechError("invalid_key", "401"); };
    await transcribed(a.id);
    expect(services.transcriptions.progress(a.id)).toMatchObject({ reason: "invalid_key", message: "OpenAI API key 不能用，請到設定的「AI」檢查。" });
    let sent = 0;
    speech.answer = () => { sent++; throw new SpeechError("no_quota", "429 insufficient_quota"); };
    await transcribed(a.id);
    expect(services.transcriptions.progress(a.id)).toMatchObject({ reason: "no_quota", message: expect.stringContaining("OpenAI 帳戶的額度用完了") });
    expect(sent, "sent once a piece, never again").toBeLessThanOrEqual(2);
  });

  it("settles who tidies, and with which key, as it starts: nothing is read again once the audio is heard", async () => {
    await withGroq();
    await withClaude();
    const a = episode();
    speech.held = true;
    services.transcriptions.start(a.id, keys);
    await new Promise((r) => setTimeout(r, 10));
    // changed while it hears: this run tidies as it started, with the key it was given
    services.aiSettings.update({ provider: "openai", model: "gpt-6.1-sol", effort: "high" });
    delete keys.anthropic;
    speech.release();
    await services.transcriptions.settled(a.id);
    expect(organizer.settings).toEqual([{ provider: "anthropic", apiKey: CLAUDE, model: "claude-haiku-5-5", effort: "low" }]);
    expect(services.reading.getArticle(a.id)!.body).toContain("## Transcript");
  });

  it("keeps what was heard for trying again, but no key: the next try brings its own", async () => {
    await withGroq();
    const a = episode();
    let fail = true;
    speech.answer = (piece) => {
      if (fail && piece.name === "part-2.mp3") throw new SpeechError("no_quota", "429");
      return [{ start: 0, end: 4, text: `${piece.name}.` }];
    };
    await transcribed(a.id);
    expect(services.transcriptions.progress(a.id)).toMatchObject({ state: "failed", reason: "no_quota" });
    // the first key is gone with the run: without one there is no trying again
    expect(code(() => services.transcriptions.start(a.id, {}))).toBe("no_groq_key");
    fail = false;
    const sentBefore = speech.calls.length;
    speech.validKeys.add("gsk_good_another_0002");
    services.transcriptions.start(a.id, { groq: "gsk_good_another_0002" });
    await services.transcriptions.settled(a.id);
    // only the piece not heard yet is sent, with the key this try brought
    expect(speech.calls.slice(sentBefore).map((c) => [c.piece.name, c.settings.apiKey])).toEqual([["part-2.mp3", "gsk_good_another_0002"]]);
    expect(services.reading.getArticle(a.id)!.body).toContain("## Transcript");
    expect(JSON.stringify(db.prepare("SELECT * FROM meta").all())).not.toMatch(/gsk_|sk-/);
  });

  it("says why it failed, for a while, leaving the article as it was", async () => {
    await withGroq();
    const a = episode();
    audioFails = new AudioError("audio_unavailable", "HTTP 404");
    await transcribed(a.id);
    expect(services.transcriptions.progress(a.id)).toEqual({ state: "failed", reason: "audio_unavailable", provider: "groq", message: "抓不到音檔（主機可能刪掉了，或暫時連不上）。" });
    audioFails = new AudioError("unsupported_audio", "m4a");
    await transcribed(a.id);
    expect(services.transcriptions.progress(a.id)).toMatchObject({ reason: "unsupported_audio" });
    audioFails = new AudioError("audio_unreadable", "parsing took too long");
    await transcribed(a.id);
    expect(services.transcriptions.progress(a.id)).toMatchObject({ reason: "audio_unreadable", message: "切音檔時花太久或出了錯（檔案可能太大或壞掉）。可以再試一次。" });
    audioFails = null;
    speech.answer = () => { throw new SpeechError("invalid_key", "401"); };
    await transcribed(a.id);
    expect(services.transcriptions.progress(a.id)).toMatchObject({ reason: "invalid_key", message: "Groq API key 不能用，請到設定檢查。" });
    expect(opened.every((o) => o.closed)).toBe(true);
    speech.answer = () => [];
    await transcribed(a.id);
    expect(services.transcriptions.progress(a.id)).toMatchObject({ reason: "error" });
    expect(services.reading.getArticle(a.id)!.body).toBe("Show notes.");
    t += 11 * 60_000;
    expect(services.transcriptions.progress(a.id)).toEqual({ state: "idle" });
  });

  it("logs why it failed on the server, with the step and piece, never a key", async () => {
    await withGroq();
    const a = episode();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      speech.answer = (_piece, call) => {
        if (call < 2) return [{ start: 0, end: 4, text: "Fine." }];
        throw new SpeechError("error", `Groq HTTP 500: upstream failed for ${GROQ}`);
      };
      pieceStarts = [0, 600, 1200];
      await transcribed(a.id);
      expect(services.transcriptions.progress(a.id)).toMatchObject({ reason: "error" });
      expect(logged).toHaveBeenCalledTimes(1);
      const line = String(logged.mock.calls[0]![0]);
      expect(line).toContain(a.id);
      expect(line).toContain("whisper-large-v3");
      expect(line).toContain("transcribe, 2/3 done");
      expect(line).toContain("error: Groq HTTP 500: upstream failed for …");
      expect(line).not.toContain(GROQ);

      logged.mockClear();
      speech.answer = () => [];
      await transcribed(episode().id); // a new one: what the first heard is kept for it
      expect(String(logged.mock.calls[0]![0])).toContain("error: nothing was heard");

      logged.mockClear();
      audioFails = new AudioError("audio_unavailable", "HTTP 404");
      await transcribed(a.id);
      expect(String(logged.mock.calls[0]![0])).toContain("audio_unavailable: HTTP 404");
    } finally {
      logged.mockRestore();
    }
  });

  it("sends a piece again when Groq is busy, waiting as long as it asks", async () => {
    let busy = 2;
    services = createServices(db, {
      now: () => t, newId: () => `b${Math.random()}`, speech, audio, organizers: [organizer], translators: [new FakeTranslator(), new FakeTranslator("openai")],
    });
    await withGroq();
    pieceStarts = [0];
    speech.answer = (piece) => {
      if (busy-- > 0) throw new SpeechError("rate_limited", "429", 5);
      return [{ start: 1, end: 2, text: `${piece.name} heard.` }];
    };
    const a = episode();
    expect((await transcribed(a.id)).body).toContain("**0:01** · part-1.mp3 heard.");
    expect(speech.calls).toHaveLength(3);
    void slept;
  });

  it("waits out Groq's hourly quota and goes on, saying until when; gives up at once when the day's is spent", async () => {
    let wake!: () => void;
    const waits: number[] = [];
    services = createServices(db, {
      now: () => t, newId: () => `w${Math.random()}`, speech, audio, organizers: [organizer], translators: [new FakeTranslator(), new FakeTranslator("openai")],
      transcriptionSleep: (ms) => { waits.push(ms); return new Promise<void>((r) => { wake = r; }); },
    });
    await withGroq();
    pieceStarts = [0];
    let busy = 1;
    speech.answer = (piece) => {
      if (busy-- > 0) throw new SpeechError("rate_limited", "429", 50 * 60_000);
      return [{ start: 1, end: 2, text: `${piece.name} heard.` }];
    };
    const a = episode();
    services.transcriptions.start(a.id, keys);
    await new Promise((r) => setTimeout(r, 20));
    // the hour's quota frees as the hour rolls on: a 20 minute piece may wait most of an hour
    expect(waits).toEqual([50 * 60_000]);
    expect(services.transcriptions.progress(a.id)).toEqual({ state: "running", step: "transcribe", done: 0, total: 1, waitingUntil: t + 50 * 60_000 });
    wake();
    await services.transcriptions.settled(a.id);
    expect(services.reading.getArticle(a.id)!.body).toContain("part-1.mp3 heard.");

    // a day's quota spent: Groq asks for hours
    speech.calls.length = 0;
    speech.answer = () => { throw new SpeechError("rate_limited", "429", 3 * 3_600_000); };
    const b = episode();
    services.transcriptions.start(b.id, keys);
    await services.transcriptions.settled(b.id);
    expect(services.transcriptions.progress(b.id)).toMatchObject({ state: "failed", reason: "rate_limited" });
    expect(speech.calls).toHaveLength(1);
  });

  it("waits longer each time Groq is busy without saying for how long", async () => {
    const waits: number[] = [];
    services = createServices(db, {
      now: () => t, newId: () => `n${Math.random()}`, speech, audio, organizers: [organizer], translators: [new FakeTranslator(), new FakeTranslator("openai")],
      transcriptionSleep: async (ms) => { waits.push(ms); },
    });
    await withGroq();
    pieceStarts = [0];
    let busy = 5;
    speech.answer = (piece) => {
      if (busy-- > 0) throw new SpeechError("rate_limited", "429");
      return [{ start: 1, end: 2, text: `${piece.name} heard.` }];
    };
    const a = episode();
    services.transcriptions.start(a.id, keys);
    await services.transcriptions.settled(a.id);
    expect(services.reading.getArticle(a.id)!.body).toContain("part-1.mp3 heard.");
    expect(waits).toEqual([60_000, 120_000, 240_000, 480_000, 960_000]);
  });

  it("sends a piece again a few times, waiting longer each time, when Groq has a passing trouble (5xx, no answer)", async () => {
    const waits: number[] = [];
    services = createServices(db, {
      now: () => t, newId: () => `x${Math.random()}`, speech, audio, organizers: [organizer], translators: [new FakeTranslator(), new FakeTranslator("openai")],
      transcriptionSleep: async (ms) => { waits.push(ms); },
    });
    await withGroq();
    pieceStarts = [0];
    let down = 4;
    speech.answer = (piece) => {
      if (down-- > 0) throw new SpeechError("error", "Groq HTTP 503", undefined, true);
      return [{ start: 1, end: 2, text: `${piece.name} heard.` }];
    };
    const a = episode();
    await transcribed(a.id);
    expect(services.reading.getArticle(a.id)!.body).toContain("part-1.mp3 heard.");
    expect(waits).toEqual([2_000, 15_000, 60_000, 120_000]);

    // still down after that: it fails, and trying again starts over
    waits.length = 0;
    speech.calls.length = 0;
    speech.answer = () => { throw new SpeechError("error", "Groq HTTP 503", undefined, true); };
    const b = episode();
    await transcribed(b.id);
    expect(services.transcriptions.progress(b.id)).toMatchObject({ state: "failed", reason: "error" });
    expect(speech.calls).toHaveLength(5);

    // an answer that will not change (a 4xx) is sent again only once, as before
    waits.length = 0;
    speech.calls.length = 0;
    speech.answer = () => { throw new SpeechError("error", "Groq HTTP 413"); };
    const c = episode();
    await transcribed(c.id);
    expect(speech.calls).toHaveLength(2);
    expect(waits).toEqual([2_000]);
  });

  it("keeps what was heard when a run fails, so trying again sends only the rest to Groq", async () => {
    await withGroq();
    pieceStarts = [0, 1200, 2400];
    let spent = false;
    speech.answer = (piece) => {
      if (piece.name === "part-3.mp3" && !spent) { spent = true; throw new SpeechError("rate_limited", "429", 3 * 3_600_000); }
      return [{ start: 1, end: 2, text: `${piece.name} heard.` }];
    };
    const a = episode();
    await transcribed(a.id);
    expect(services.transcriptions.progress(a.id)).toMatchObject({ state: "failed", reason: "rate_limited" });
    expect(speech.calls.map((c) => c.piece.name).sort()).toEqual(["part-1.mp3", "part-2.mp3", "part-3.mp3"]);
    speech.calls.length = 0;
    const body = (await transcribed(a.id)).body;
    expect(speech.calls.map((c) => c.piece.name)).toEqual(["part-3.mp3"]);
    expect(body).toContain("**0:01** · part-1.mp3 heard.");
    expect(body).toContain("**40:01** · part-3.mp3 heard.");
  });

  it("still sends a piece again after a failure once Groq was only busy before it", async () => {
    await withGroq();
    pieceStarts = [0];
    const answers = ["busy", "error"];
    speech.answer = (piece) => {
      const next = answers.shift();
      if (next === "busy") throw new SpeechError("rate_limited", "429", 5);
      if (next === "error") throw new SpeechError("error", "HTTP 502");
      return [{ start: 1, end: 2, text: `${piece.name} heard.` }];
    };
    const a = episode();
    expect((await transcribed(a.id)).body).toContain("part-1.mp3 heard.");
    expect(speech.calls).toHaveLength(3);
  });

  it("takes show notes that merely have a Transcript heading for an episode still without one", async () => {
    await withGroq();
    pieceStarts = [0];
    speech.answer = (piece) => [{ start: 1, end: 2, text: `${piece.name} heard.` }];
    const a = episode("Notes.\n\n## Transcript\n\nRead it on our site.");
    expect((await transcribed(a.id)).body).toContain("**0:01** · part-1.mp3 heard.");
  });
});
