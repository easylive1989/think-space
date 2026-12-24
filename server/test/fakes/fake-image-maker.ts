import sharp from "sharp";
import type { ImageProvider } from "@think/shared";
import { ImageError, type ImageAsk, type ImageMaker } from "../../src/application/image-maker";

/** draws a small grey PNG for any description; `answer` replaces it (throw to fail); held calls wait for release() */
export class FakeImageMaker implements ImageMaker {
  constructor(public provider: ImageProvider = "openai") {}
  calls: { ask: ImageAsk; config: { model: string; apiKey: string }; signal: AbortSignal }[] = [];
  validKeys = new Set(["sk-proj-good-1234", "AIza-good-1234"]);
  answer: (() => Promise<Uint8Array>) | null = null;
  held = false;
  private waiting: (() => void)[] = [];

  release() {
    this.held = false;
    for (const w of this.waiting.splice(0)) w();
  }

  async make(ask: ImageAsk, config: { model: string; apiKey: string }, signal: AbortSignal) {
    this.calls.push({ ask, config, signal });
    if (!this.validKeys.has(config.apiKey)) throw new ImageError("invalid_key", `HTTP 401 invalid key ${config.apiKey}`);
    if (this.held) {
      await new Promise<void>((resolve, reject) => {
        this.waiting.push(resolve);
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }
    if (this.answer) return this.answer();
    const [w, h] = ask.shape === "tall" ? [20, 30] : ask.shape === "square" ? [20, 20] : [30, 20];
    return new Uint8Array(await sharp({ create: { width: w, height: h, channels: 3, background: "#888888" } }).png().toBuffer());
  }
}
