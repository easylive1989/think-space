import type { AiProvider } from "@think/shared";
import type { TranslatorSettings } from "../../src/application/translator";
import type { EpisodeContext, TranscriptOrganizer } from "../../src/application/transcript-organizer";

/** tidies by keeping every line as a paragraph, or does what a test tells it */
export class FakeOrganizer implements TranscriptOrganizer {
  constructor(public provider: AiProvider = "anthropic") {}
  organizeCalls: { episode: EpisodeContext; lines: string }[] = [];
  answer: ((lines: string, call: number) => string | Promise<string>) | null = null;

  /** what each run was tidied with: the provider, model, effort and key */
  settings: TranslatorSettings[] = [];

  async organize(episode: EpisodeContext, lines: string, settings: TranslatorSettings) {
    this.settings.push(settings);
    const call = this.organizeCalls.push({ episode, lines }) - 1;
    if (this.answer) return this.answer(lines, call);
    return lines.split("\n").join("\n\n");
  }
}
