import type { AiProvider, TranslationFailure } from "@think/shared";
import type { AiConfig } from "./ai-settings";

/** what translating takes: the provider's key, and the model and effort chosen on the settings page */
export type TranslatorSettings = AiConfig;

/** a piece of an article to translate: its title, or a part of its body, with ⟦n⟧ placeholders to keep as they are */
export interface TranslatePart { kind: "title" | "body"; text: string; /** the article's title, as context */ articleTitle: string }

/** cut_off: the answer ran out of room; the part is translated again in halves */
export type TranslateErrorReason = TranslationFailure | "cut_off";

export class TranslateError extends Error {
  constructor(public reason: TranslateErrorReason, message: string) {
    super(message);
  }
}

/** turns English (or any language) into Traditional Chinese; the use cases only know this (tests give a fake) */
export interface Translator {
  /** whose models it asks */
  provider: AiProvider;
  /** resolves when the key can use the model; throws TranslateError("invalid_key") when it cannot */
  check(settings: TranslatorSettings): Promise<void>;
  /** the part in Traditional Chinese; throws TranslateError, or the signal's reason once aborted */
  translate(part: TranslatePart, settings: TranslatorSettings, signal: AbortSignal): Promise<string>;
}
