import Anthropic from "@anthropic-ai/sdk";
import { AgentModelError, type AgentModel, type AgentTurn, type AgentUsage } from "../../application/agent-model";
import { clipDetail, httpDetail } from "./chat";

const ANTHROPIC_API = "https://api.anthropic.com";
/** searches in one step at most */
const WEB_SEARCHES = 5;

type Block = Anthropic.Beta.BetaContentBlockParam;
type Message = Anthropic.Beta.BetaMessageParam;

/** the conversation as Claude reads it: the model's own turns as it gave them (thinking and all), results as tool_result */
function claudeMessages(turns: AgentTurn[]): Message[] {
  const out: Message[] = [];
  const push = (role: "user" | "assistant", blocks: Block[]) => {
    const prev = out.at(-1);
    // two user turns running (a tool's results, then words) are one message to Claude
    if (prev && prev.role === role && Array.isArray(prev.content)) prev.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const t of turns) {
    if (t.role === "user") {
      push("user", [
        ...(t.images ?? []).map((img): Block => ({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.base64 } })),
        ...(t.pdfs ?? []).map((pdf): Block => ({ type: "document", title: pdf.name, source: { type: "base64", media_type: "application/pdf", data: pdf.base64 } })),
        { type: "text", text: t.text || "（沒有文字）" },
      ]);
    } else if (t.role === "assistant") {
      const blocks = Array.isArray(t.carry) ? (t.carry as Block[]) : [
        ...(t.text ? [{ type: "text", text: t.text } as Block] : []),
        ...t.calls.map((c): Block => ({ type: "tool_use", id: c.id, name: c.name, input: c.input as Record<string, unknown> })),
      ];
      push("assistant", blocks);
    } else {
      push("user", t.results.map((r): Block => ({ type: "tool_result", tool_use_id: r.id, content: r.content, ...(r.isError ? { is_error: true } : {}) })));
    }
  }
  return out;
}

/** Claude counts the input it read from its cache, or wrote to it, apart from the rest: all of it is input here */
function usageOf(u: Anthropic.Beta.BetaUsage): AgentUsage {
  const cached = u.cache_read_input_tokens ?? 0;
  return { inputTokens: u.input_tokens + cached + (u.cache_creation_input_tokens ?? 0), cachedTokens: cached, outputTokens: u.output_tokens };
}

function failure(err: unknown, signal: AbortSignal): unknown {
  if (signal.aborted) return signal.reason ?? err;
  if (err instanceof AgentModelError) return err;
  const detail = err instanceof Anthropic.APIError && err.status ? httpDetail(err.status, JSON.stringify(err.error ?? {}))
    // (the SDK quotes a tool call it cannot parse, and that is the owner's content: only what went wrong is kept)
    : err instanceof Error && err.message ? clipDetail(err.message.replace(/\bJSON: [\s\S]*$/, "").trim()) : undefined;
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return new AgentModelError("invalid_key", detail);
  if (err instanceof Anthropic.RateLimitError) return new AgentModelError("rate_limited", detail);
  return new AgentModelError("error", detail);
}

/**
 * AI 生成 with Claude: adaptive thinking, the tools, its words streamed. Its own turns go back as it gave them (carry:
 * the message's content), as Claude wants its thinking kept with the tool calls it led to. The key is the owner's and
 * goes nowhere else. baseURL: only for tests and e2e (a fake Messages API).
 */
export function createClaudeAgent(opts: { baseURL?: string } = {}): AgentModel {
  return {
    provider: "anthropic",
    async step(request, config, signal, onText) {
      try {
        const client = new Anthropic({ apiKey: config.apiKey, baseURL: opts.baseURL ?? ANTHROPIC_API });
        const stream = client.beta.messages.stream({
          model: config.model,
          max_tokens: request.maxTokens,
          thinking: { type: "adaptive" },
          output_config: { effort: config.effort as "low" | "medium" | "high" | "xhigh" | "max" },
          system: request.system,
          ...(request.tools.length || request.webSearch ? {
            tools: [
              ...request.tools.map((t): Anthropic.Beta.BetaToolUnion => ({ name: t.name, description: t.description, input_schema: t.schema as Anthropic.Beta.BetaTool.InputSchema })),
              // Claude's own search: Anthropic searches the web, our server never does
              ...(request.webSearch ? [{ type: "web_search_20250305" as const, name: "web_search" as const, max_uses: WEB_SEARCHES }] : []),
            ],
            tool_choice: { type: request.wordsOnly ? "none" as const : "auto" as const },
          } : {}),
          messages: claudeMessages(request.turns),
        }, { signal });
        stream.on("text", (delta) => onText(delta));
        const message = await stream.finalMessage();
        const usage = usageOf(message.usage);
        if (message.stop_reason === "refusal") return { text: "", calls: [], stop: "refused", why: "Claude 拒絕回答", usage };
        const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
        const calls = message.content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, input: b.input }] : []));
        const searches = message.content.flatMap((b) => {
          const query = b.type === "server_tool_use" && b.name === "web_search" ? (b.input as { query?: unknown } | null)?.query : undefined;
          return typeof query === "string" ? [query] : [];
        });
        const searched = searches.length ? { searches } : {};
        // cut off (its own limit, or the model's context is full), maybe in the middle of a call: its input is not whole
        if (message.stop_reason === "max_tokens" || message.stop_reason === "model_context_window_exceeded") return { text, calls: [], stop: "cut_off", usage, ...searched };
        // a long turn of searches paused: sent back as it is, Claude goes on
        if (message.stop_reason === "pause_turn") return { text, calls: [], carry: message.content, stop: "pause", usage, ...searched };
        return { text, calls, carry: message.content, stop: calls.length ? "tool" : "end", usage, ...searched };
      } catch (err) {
        throw failure(err, signal);
      }
    },
  };
}
