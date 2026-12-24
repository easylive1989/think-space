import Anthropic from "@anthropic-ai/sdk";
import type { TranscriptOrganizer } from "../../application/transcript-organizer";
import type { TranslatorSettings } from "../../application/translator";

export const ORGANIZE_SYSTEM = `You tidy part of a podcast's machine transcript into paragraphs to read.

The input is one line per stretch of speech: its start time in seconds in square brackets, then the words heard.

Output one line per paragraph, paragraphs separated by a blank line, each as:
[start time] words

Rules:
- A paragraph starts with the exact start time of the first input line it holds, copied as written. Times only go forward.
- The first paragraph starts at the first input line's time.
- Start a new paragraph about every 30 to 90 seconds, at the end of a sentence.
- Do not say who speaks: no names, roles or labels before the words.
- Keep every word that was said, in order, in the language it was said in. Only fix punctuation, capital letters and obvious mishearings of names. Do not summarise, translate, shorten or add anything.
- Output only the paragraphs: no preface, no notes, no code fences.`;

const ANTHROPIC_API = "https://api.anthropic.com";

/** Claude through the Anthropic SDK, with the owner's key (the translation settings); baseURL only for tests and e2e */
export function createClaudeOrganizer(opts: { baseURL?: string } = {}): TranscriptOrganizer {
  const ask = async (system: string, content: string, s: TranslatorSettings, signal: AbortSignal, maxTokens: number) => {
    const client = new Anthropic({ apiKey: s.apiKey, baseURL: opts.baseURL ?? ANTHROPIC_API });
    try {
      const message = await client.messages.stream({
        model: s.model, max_tokens: maxTokens, thinking: { type: "adaptive" }, output_config: { effort: s.effort as "low" | "medium" | "high" | "xhigh" | "max" },
        system, messages: [{ role: "user", content }],
      }, { signal }).finalMessage();
      if (message.stop_reason === "refusal" || message.stop_reason === "max_tokens") throw new Error(`stopped: ${message.stop_reason}`);
      return message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    } catch (err) {
      if (signal.aborted) throw signal.reason ?? err;
      // nothing of the key or the request in what is said
      throw new Error(err instanceof Anthropic.APIError ? `Claude HTTP ${err.status ?? "error"}` : "Claude failed");
    }
  };
  const about = (e: { title: string; notes: string }) => `Episode title: ${e.title}\n\nShow notes:\n${e.notes.slice(0, 6000) || "(none)"}`;
  return {
    provider: "anthropic",
    async organize(episode, lines, s, signal) {
      return ask(ORGANIZE_SYSTEM, `${about(episode)}\n\nTranscript part:\n${lines}`, s, signal, 32_000);
    },
  };
}
