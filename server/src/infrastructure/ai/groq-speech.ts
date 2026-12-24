import type { SpeechToText } from "../../application/speech-to-text";
import { createWhisperSpeech } from "./whisper-speech";

const GROQ = "https://api.groq.com/openai/v1";

/** Groq's OpenAI-compatible speech to text (Whisper). baseURL: a stand-in for tests and e2e (config.groqBaseUrl), never production */
export function createGroqSpeech(opts: { baseURL?: string } = {}): SpeechToText {
  return createWhisperSpeech({ name: "Groq", base: opts.baseURL ?? GROQ, checkPath: () => "/models" });
}
