import Anthropic from "@anthropic-ai/sdk";
import { BriefError, type BriefWriter } from "../../application/brief-writer";

const ANTHROPIC_API = "https://api.anthropic.com";
/** a brief is short (at most 1,000 characters); the rest is room for thinking. 逐段大意 asks with its own (ask.maxTokens) */
const MAX_TOKENS = 16_000;

/** AI 簡介 with Claude through the Anthropic SDK, its words streamed as they come; baseURL only for tests and e2e */
export function createClaudeBriefWriter(opts: { baseURL?: string } = {}): BriefWriter {
  return {
    provider: "anthropic",
    structured: true,
    async write(ask, s, signal, onText) {
      const client = new Anthropic({ apiKey: s.apiKey, baseURL: opts.baseURL ?? ANTHROPIC_API });
      try {
        const stream = client.messages.stream({
          model: s.model, max_tokens: ask.maxTokens ?? MAX_TOKENS, thinking: { type: "adaptive" },
          output_config: {
            effort: s.effort as "low" | "medium" | "high" | "xhigh" | "max",
            ...(ask.schema ? { format: { type: "json_schema" as const, schema: ask.schema } } : {}),
          },
          system: ask.system, messages: [{ role: "user", content: ask.text }],
        }, { signal });
        stream.on("text", (delta) => onText(delta));
        const message = await stream.finalMessage();
        if (message.stop_reason === "refusal") throw new BriefError("refused", "refused");
        // what thinking left of max_tokens was not enough: the answer is cut short (or there is none), so not read
        if (message.stop_reason === "max_tokens") {
          const thinking = message.usage.output_tokens_details?.thinking_tokens;
          throw new BriefError("error", `Claude stopped at max_tokens (${message.usage.output_tokens} output tokens${thinking === undefined ? "" : `, ${thinking} of them thinking`})`);
        }
        return message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
      } catch (err) {
        if (signal.aborted) throw signal.reason ?? err;
        if (err instanceof BriefError) throw err;
        if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) throw new BriefError("invalid_key", "invalid key");
        if (err instanceof Anthropic.RateLimitError) throw new BriefError("rate_limited", "rate limited");
        // nothing of the key or the request in what is said
        throw new BriefError("error", err instanceof Anthropic.APIError ? `Claude HTTP ${err.status ?? "error"}` : "Claude failed");
      }
    },
  };
}
