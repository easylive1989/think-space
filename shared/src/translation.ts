import { aiModel } from "./ai-providers";

/** AI translation of articles into Traditional Chinese (docs/superpowers/specs/2026-11-01-article-translation-design.md) */

/** edited: the article was changed while it was translated; bad_result: the model kept getting the placeholders wrong */
export type TranslationFailure = "invalid_key" | "rate_limited" | "refused" | "too_long" | "edited" | "bad_result" | "error";

/**
 * a translation in progress lives on the server only while it waits or runs; a finished one replaces the article's
 * title and body (2026-11-17: the original is not kept). Only an article still in the inbox is translated (2026-11-24)
 */
export type TranslationProgress =
  | { state: "idle" }
  /** waiting for one of the two translations going at once to end */
  | { state: "queued" }
  | { state: "running"; done: number; total: number; title?: string; /** the parts translated so far, from the start */ body: string }
  /** message: in Chinese, for the CLI; the site says it from the reason, in the reader's language */
  | { state: "failed"; reason: TranslationFailure; message: string };

/** articles longer than this ask before translating, with an estimate of the cost */
export const TRANSLATE_CONFIRM_CHARS = 30_000;

/**
 * A rough cost in US$: about four characters a token going in, the Chinese coming out (and the model's thinking)
 * about as many tokens again and a half. Only to tell a long article's few cents from its dollars; null for a model
 * whose price is not known.
 */
export function estimateTranslationCost(chars: number, model: string): number | null {
  const info = aiModel(model);
  if (info?.input === undefined || info.output === undefined) return null;
  const input = chars / 4 + 1000;
  const output = input * 1.5;
  return (input * info.input + output * info.output) / 1_000_000;
}
