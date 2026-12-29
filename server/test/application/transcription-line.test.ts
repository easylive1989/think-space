import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnyArticleRepository } from "../../src/domain/repositories";
import type { AiSettingsService } from "../../src/application/ai-settings";
import type { SpeechSettingsService } from "../../src/application/speech-settings";
import { SpeechError } from "../../src/application/speech-to-text";
import { createTranscriptionLine, createTranscriptionService } from "../../src/application/transcription-service";

/** episodes "one", "two"…: what each piece is answered, attempt by attempt (after ms; busy: 429, and how long to wait) */
type Script = Record<string, { after: number; busy?: number }[]>;

function podcast(script: Script) {
  const ids = [...new Set(Object.keys(script).map((k) => k.split(":")[0]!))];
  const articles = new Map(ids.map((id) => [id, { id, title: id, body: "簡介", audioUrl: `https://h.example/${id}.mp3`, version: 1, format: "markdown" }]));
  const attempts = new Map<string, number>();
  const heard: string[] = [];
  const service = createTranscriptionService({
    uow: { run: (work) => work() },
    articles: { get: (id: string) => articles.get(id), save: (a: { id: string }) => { articles.set(a.id, a as never); } } as unknown as AnyArticleRepository,
    speechSettings: { forTranscribing: () => ({ apiKey: "k", model: "whisper-large-v3-turbo" }) } as unknown as SpeechSettingsService,
    aiSettings: { forRunning: () => { throw new Error("no key"); } } as unknown as AiSettingsService,
    speech: {
      async transcribe(piece: { name: string }) {
        const n = attempts.get(piece.name) ?? 0;
        attempts.set(piece.name, n + 1);
        const step = script[piece.name]![n]!;
        await new Promise((resolve) => setTimeout(resolve, step.after));
        if (step.busy) throw new SpeechError("rate_limited", "429", step.busy);
        heard.push(piece.name);
        return [{ start: 0, end: 1, text: piece.name }];
      },
    } as never,
    audio: {
      async open(url: string) {
        const id = url.split("/").at(-1)!.replace(".mp3", "");
        const pieces = Object.keys(script).filter((k) => k.startsWith(`${id}:`));
        return { close: async () => {}, pieces: pieces.map((name, i) => ({ start: i * 100, read: async () => ({ bytes: new Uint8Array(1), name, type: "audio/mpeg" }) })) };
      },
    } as never,
    organizers: {}, now: Date.now, line: createTranscriptionLine(),
  });
  return { service, articles, heard };
}

describe("an episode waiting out the quota", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("gives its turn to the next episode, and goes on when a piece is refused as it stands in the line again", async () => {
    const p = podcast({
      // refused at once, back in the line at 50
      "one:0": [{ after: 0, busy: 50 }, { after: 20 }],
      "one:1": [{ after: 70 }],
      // refused at 100, while the first piece stands in the line behind episode two; done waiting at 160
      "one:2": [{ after: 30, busy: 60 }, { after: 5 }],
      "two:0": [{ after: 200 }],
      "three:0": [{ after: 5 }],
    });
    p.service.start("one", {});
    p.service.start("two", {});
    p.service.start("three", {});
    await vi.advanceTimersByTimeAsync(3_000);
    expect(p.heard).toContain("two:0");
    for (const id of ["one", "two", "three"]) {
      expect(p.service.progress(id), id).toEqual({ state: "idle" });
      expect(p.articles.get(id)!.body, id).toContain(`${id}:0`);
    }
  });

  it("cancelled in the line, leaves it to the others", async () => {
    const p = podcast({ "one:0": [{ after: 0, busy: 50 }, { after: 20 }], "two:0": [{ after: 200 }], "three:0": [{ after: 5 }] });
    p.service.start("one", {});
    p.service.start("two", {});
    await vi.advanceTimersByTimeAsync(100);
    expect(p.service.cancel("one")).toBe(true);
    p.service.start("three", {});
    await vi.advanceTimersByTimeAsync(3_000);
    expect(p.service.progress("three")).toEqual({ state: "idle" });
    expect(p.articles.get("three")!.body).toContain("three:0");
    expect(p.articles.get("one")!.body).toBe("簡介");
  });
});
