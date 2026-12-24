import { SpeechError, type AudioPiece, type SpeechSettings, type SpeechToText, type SpokenSegment } from "../../src/application/speech-to-text";

/** speech to text that says two things per piece (at 0s and 10s, naming the piece), or what a test tells it */
export class FakeSpeech implements SpeechToText {
  calls: { piece: AudioPiece; settings: SpeechSettings }[] = [];
  validKeys = new Set(["gsk_good_0000000001"]);
  answer: ((piece: AudioPiece, call: number) => SpokenSegment[] | Promise<SpokenSegment[]>) | null = null;
  held = false;
  private waiting: (() => void)[] = [];

  checked: SpeechSettings[] = [];

  async check(s: SpeechSettings) {
    this.checked.push(s);
    if (!this.validKeys.has(s.apiKey)) throw new SpeechError("invalid_key", "invalid key");
  }

  release() {
    this.held = false;
    for (const w of this.waiting.splice(0)) w();
  }

  async transcribe(piece: AudioPiece, settings: SpeechSettings, signal: AbortSignal): Promise<SpokenSegment[]> {
    const call = this.calls.push({ piece, settings }) - 1;
    if (this.held) {
      await new Promise<void>((resolve, reject) => {
        this.waiting.push(resolve);
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }
    if (signal.aborted) throw signal.reason;
    if (!this.validKeys.has(settings.apiKey)) throw new SpeechError("invalid_key", "invalid key");
    if (this.answer) return this.answer(piece, call);
    return [
      { start: 0, end: 4, text: `${piece.name} starts.` },
      { start: 10, end: 14, text: "It goes on." },
    ];
  }
}
