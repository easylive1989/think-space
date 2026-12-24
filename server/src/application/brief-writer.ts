import type { AiProvider, BriefFailure } from "@think/shared";
import type { AiConfig } from "./ai-settings";

/** refused, cut short, or nothing: why a brief was not written (BriefFailure, without the CLI's words) */
export class BriefError extends Error {
  constructor(public reason: BriefFailure, message: string) {
    super(message);
  }
}

/**
 * what a model is asked with: the rules (domain/brief.ts BRIEF_SYSTEM) and the one message (briefAsk); schema: the JSON
 * the answer is held to (only for a writer that is `structured`); maxTokens: what it may spend, thinking included
 * (a writer's own default when not given)
 */
export interface BriefAsk { system: string; text: string; schema?: Record<string, unknown>; maxTokens?: number }

/**
 * Writes AI 簡介 with a provider's model, its words streamed to onText as they come. The use cases only know this
 * (one a provider; tests give a fake). Throws BriefError, or the signal's reason once aborted.
 */
export interface BriefWriter {
  provider: AiProvider;
  /** whether it holds the model to an ask's schema (an answer cut short, or none at all, throws BriefError either way) */
  structured?: boolean;
  write(ask: BriefAsk, settings: AiConfig, signal: AbortSignal, onText: (delta: string) => void): Promise<string>;
}
