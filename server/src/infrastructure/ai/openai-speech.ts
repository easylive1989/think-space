import type { SpeechToText } from "../../application/speech-to-text";
import { createWhisperSpeech } from "./whisper-speech";

const OPENAI = "https://api.openai.com";

/**
 * OpenAI's speech to text (whisper-1: the one of its models that answers with timed segments), with the AI section's
 * OpenAI key. baseURL: the same stand-in as the chat's (config.openaiBaseUrl, web/e2e/fake-openai.ts), never production
 */
export function createOpenAiSpeech(opts: { baseURL?: string } = {}): SpeechToText {
  const base = `${(opts.baseURL ?? OPENAI).replace(/\/$/, "")}/v1`;
  return createWhisperSpeech({ name: "OpenAI", base, checkPath: (model) => `/models/${encodeURIComponent(model)}` });
}
