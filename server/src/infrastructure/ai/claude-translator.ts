import Anthropic from "@anthropic-ai/sdk";
import { TranslateError, type TranslatePart, type Translator, type TranslatorSettings } from "../../application/translator";

/** the rules every part is translated by; the CLI's skill (skills/think-space-translate) gives a local model the same */
export const TRANSLATE_SYSTEM = `You translate parts of an article, written in Markdown, into Traditional Chinese as used in Taiwan (繁體中文，台灣用語).

Rules:
- Output only the translation of the text you are given: no preface, no notes, no code fences around it.
- Keep the Markdown structure exactly: the same headings, lists, block quotes, tables, emphasis and paragraph breaks, in the same order.
- Placeholders like ⟦0⟧, ⟦12⟧ stand for code, links, images, mentions and other pieces that must not change. Copy every placeholder exactly once, unchanged, where it belongs in the sentence. Never add, drop, translate or renumber one.
- Translate link text and the words inside coloured text; the placeholders around them stay.
- Translate faithfully and naturally; do not summarise, shorten, or add anything.
- The first time a proper noun or technical term appears in this part, give the original in parentheses after it, for example 注意力機制（attention）.
- If the text is already Traditional Chinese, return it as it is; if it is Simplified Chinese, convert it to Traditional Chinese with Taiwanese usage.`;

const MAX_TOKENS = 32_000;

function failure(err: unknown, signal: AbortSignal): unknown {
  if (signal.aborted) return signal.reason ?? err;
  if (err instanceof TranslateError) return err;
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new TranslateError("invalid_key", "invalid key");
  }
  if (err instanceof Anthropic.RateLimitError) return new TranslateError("rate_limited", "rate limited");
  if (err instanceof Anthropic.APIError) return new TranslateError("error", "翻譯失敗，請再試一次。");
  return new TranslateError("error", "翻譯失敗，請再試一次。");
}

const ANTHROPIC_API = "https://api.anthropic.com";

/**
 * Translating with Claude through the Anthropic SDK; the key is the owner's, from the settings page, and goes nowhere
 * else (not into errors or logs). baseURL: only for tests and e2e (a fake Messages API); production leaves it unset.
 * Both are always given, so the SDK never takes an address or a credential from the environment on its own.
 */
export function createClaudeTranslator(opts: { baseURL?: string } = {}): Translator {
  const client = (s: TranslatorSettings) => new Anthropic({ apiKey: s.apiKey, baseURL: opts.baseURL ?? ANTHROPIC_API });
  return {
    provider: "anthropic",
    async check(s) {
      try {
        await client(s).models.retrieve(s.model);
      } catch (err) {
        if (err instanceof Anthropic.APIError && (err.status === 401 || err.status === 403 || err.status === 404)) {
          throw new TranslateError("invalid_key", "invalid key");
        }
        throw new TranslateError("error", "could not check the key");
      }
    },

    async translate(part: TranslatePart, s, signal) {
      // Claude's own fallback on a refusal, where the model has one (not Haiku)
      const fallback = s.model === "claude-haiku-5-5" ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };
      const ask = part.kind === "title"
        ? `Translate this article title. Output only the translated title, on one line.\n\n${part.text}`
        : `The article is titled: ${part.articleTitle}\n\nTranslate this part of it:\n\n${part.text}`;
      try {
        const message = await client(s).beta.messages.stream({
          model: s.model,
          max_tokens: MAX_TOKENS,
          thinking: { type: "adaptive" },
          output_config: { effort: s.effort as "low" | "medium" | "high" | "xhigh" | "max" },
          system: TRANSLATE_SYSTEM,
          messages: [{ role: "user", content: ask }],
          ...fallback,
        }, { signal }).finalMessage();
        if (message.stop_reason === "refusal") throw new TranslateError("refused", "refused");
        if (message.stop_reason === "max_tokens") throw new TranslateError("cut_off", "cut off");
        const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
        if (!text.trim()) throw new TranslateError("error", "翻譯失敗，請再試一次。");
        return text;
      } catch (err) {
        throw failure(err, signal);
      }
    },
  };
}
