import { speechProviderOf, type SpeechModel, type SpeechProvider } from "@think/shared";

/** what transcribing takes: the chosen model and its provider's key (Groq's, or the AI section's OpenAI key) */
export interface SpeechSettings { apiKey: string; model: SpeechModel }

/** a piece of audio to send: at most what the service takes in one request */
export interface AudioPiece { bytes: Uint8Array; /** a file name the service knows the format by, e.g. part.mp3 */ name: string; type: string }

/** a stretch of what was said, in seconds from the start of the piece */
export interface SpokenSegment { start: number; end: number; text: string }

/** no_quota: the account has no credit left (OpenAI's insufficient_quota): sending again does not help */
export type SpeechErrorReason = "invalid_key" | "rate_limited" | "no_quota" | "error";

export class SpeechError extends Error {
  /**
   * rate_limited: how long the service asks to wait, when it says. transient: an error that may pass (the service's
   * own 5xx, or no answer), worth sending again a few times; a 4xx will answer the same
   */
  constructor(public reason: SpeechErrorReason, message: string, public retryAfterMs?: number, public transient = false) {
    super(message);
  }
}

/** turns speech into timed text; the use cases only know this (tests give a fake) */
export interface SpeechToText {
  /** resolves when the key works; throws SpeechError("invalid_key") when it does not */
  check(settings: SpeechSettings): Promise<void>;
  /** what is said in the piece; throws SpeechError, or the signal's reason once aborted */
  transcribe(piece: AudioPiece, settings: SpeechSettings, signal: AbortSignal): Promise<SpokenSegment[]>;
}

/** one SpeechToText for every provider: each request goes to the chosen model's provider */
export function routedSpeech(byProvider: Record<SpeechProvider, SpeechToText>): SpeechToText {
  const of = (s: SpeechSettings) => byProvider[speechProviderOf(s.model)];
  return {
    check: (s) => of(s).check(s),
    transcribe: (piece, s, signal) => of(s).transcribe(piece, s, signal),
  };
}
