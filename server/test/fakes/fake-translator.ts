import type { AiProvider } from "@think/shared";
import { TranslateError, type TranslatePart, type Translator, type TranslatorSettings } from "../../src/application/translator";

/**
 * A translator that prefixes each line with 譯: (placeholders kept), or does what a test tells it. Calls wait for
 * release() when held, so a test can look at a run in progress.
 */
export class FakeTranslator implements Translator {
  constructor(public provider: AiProvider = "anthropic") {}
  calls: { part: TranslatePart; settings: TranslatorSettings }[] = [];
  validKeys = new Set(["sk-ant-good-1234", "sk-proj-good-1234", "AIza-good-1234"]);
  /** answers one part instead of the default; throw to fail it */
  answer: ((part: TranslatePart, call: number) => string | Promise<string>) | null = null;
  held = false;
  inFlight = 0;
  maxInFlight = 0;
  private waiting: (() => void)[] = [];

  async check(s: TranslatorSettings) {
    if (!this.validKeys.has(s.apiKey)) throw new TranslateError("invalid_key", "invalid key");
  }

  release() {
    this.held = false;
    for (const w of this.waiting.splice(0)) w();
  }

  async translate(part: TranslatePart, settings: TranslatorSettings, signal: AbortSignal): Promise<string> {
    const call = this.calls.push({ part, settings }) - 1;
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      if (this.held) {
        await new Promise<void>((resolve, reject) => {
          this.waiting.push(resolve);
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      }
      if (signal.aborted) throw signal.reason;
      if (this.answer) return await this.answer(part, call);
      return part.text.split("\n").map((l) => (l.trim() ? `譯:${l}` : l)).join("\n");
    } finally {
      this.inFlight--;
    }
  }
}
