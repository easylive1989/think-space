/**
 * Speech to text for podcast episodes, with Groq or OpenAI's Whisper (docs/superpowers/specs/2026-11-02-podcast-transcript-design.md;
 * OpenAI 2026-11-17): both take the same request (audio/transcriptions, timed segments back)
 */

import type { AiProvider, KeyOwner } from "./ai-providers";

export type SpeechProvider = "groq" | "openai";
export const SPEECH_PROVIDER_NAMES: Record<SpeechProvider, string> = { groq: "Groq", openai: "OpenAI" };

export interface SpeechModelInfo {
  id: string;
  /** who hears it: Groq, or OpenAI with the AI section's OpenAI key */
  provider: SpeechProvider;
  label: string;
  /** US$ per hour of audio; only for a rough estimate */
  perHour: number;
}

export const SPEECH_MODELS = [
  { id: "whisper-large-v3", provider: "groq", label: "Whisper large v3（建議，較準）", perHour: 0.111 },
  { id: "whisper-large-v3-turbo", provider: "groq", label: "Whisper large v3 turbo（較便宜、較快）", perHour: 0.04 },
  { id: "whisper-1", provider: "openai", label: "OpenAI Whisper", perHour: 0.36 },
] as const satisfies readonly SpeechModelInfo[];

export type SpeechModel = (typeof SPEECH_MODELS)[number]["id"];
export const DEFAULT_SPEECH_MODEL: SpeechModel = "whisper-large-v3";
export const isSpeechModel = (v: unknown): v is SpeechModel => SPEECH_MODELS.some((m) => m.id === v);
export const speechProviderOf = (model: SpeechModel): SpeechProvider => SPEECH_MODELS.find((m) => m.id === model)!.provider;

/** what the settings page sees: the chosen model (the keys are in the browser alone) */
export interface SpeechSettingsView { model: SpeechModel }
export interface SpeechSettingsInput { model: SpeechModel }

/** the keys a transcript needs: the one that hears (Groq's or OpenAI's), and AI 翻譯's provider's, which tidies */
export const keysForTranscribing = (model: SpeechModel, tidiedBy: AiProvider): KeyOwner[] =>
  [...new Set<KeyOwner>([speechProviderOf(model), tidiedBy])];

/** no_quota: OpenAI's account has no credit left (waiting does not help) */
export type TranscriptionFailure = "invalid_key" | "rate_limited" | "no_quota" | "audio_unavailable" | "unsupported_audio" | "audio_unreadable" | "too_long" | "error";
export type TranscriptionStep = "download" | "transcribe" | "organize";

/** an article's transcript being made from its audio: only in the server's memory, until it is written into the article */
export type TranscriptionProgress =
  | { state: "idle" }
  /** another episode is being transcribed first */
  | { state: "queued" }
  /** waitingUntil: the service's quota (Groq's hourly one) is used up, the run goes on by itself then (epoch ms) */
  | { state: "running"; step: TranscriptionStep; done: number; total: number; waitingUntil?: number }
  /** provider: whose speech model failed; message: in Chinese, for the CLI (the site says it from the reason) */
  | { state: "failed"; reason: TranscriptionFailure; provider: SpeechProvider; message: string };

/**
 * whether an article already has a transcript, as YouTube's and podcasts' are written: a "Transcript" heading with a
 * line starting at its time in bold under it (show notes may have a Transcript heading of their own)
 */
export const hasTranscript = (body: string) => /^#{1,6}[ \t]+Transcript[ \t]*\n(?:[ \t]*\n)*\*\*\d+(?::\d{2}){1,2}\*\*/m.test(body);
