import type { AiProvider } from "@think/shared";
import type { TranslatorSettings } from "./translator";

/** an episode as Claude is told of it, to get its names and words right */
export interface EpisodeContext { title: string; notes: string }

/**
 * Tidies what speech to text heard into paragraphs to read (punctuation, sentences joined; who speaks is not told). Uses the provider, key and model chosen for AI 翻譯. Throws on any failure, or the
 * signal's reason once aborted: the transcript is then kept as heard. The use cases only know this.
 */
export interface TranscriptOrganizer {
  /** whose models it asks */
  provider: AiProvider;
  /** a run of heard lines ("[12.0] words") as paragraphs ("[12.0] words", one a line) */
  organize(episode: EpisodeContext, lines: string, settings: TranslatorSettings, signal: AbortSignal): Promise<string>;
}
