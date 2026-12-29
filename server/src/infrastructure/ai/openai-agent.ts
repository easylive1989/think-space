import { AgentModelError, type AgentModel, type AgentTurn, type AgentUsage } from "../../application/agent-model";
import { callSignal, ChatError, clipDetail, fetchRetried, httpFailure, sseData, STOPPED_DETAIL } from "./chat";

const OPENAI_API = "https://api.openai.com";

interface OutputItem {
  type: string;
  id?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  content?: { type: string; text?: string; refusal?: string }[];
  /** a web_search_call's: what it searched for */
  action?: { type?: string; query?: string };
}
interface ResponseUsage { input_tokens?: number; input_tokens_details?: { cached_tokens?: number } | null; output_tokens?: number }
interface ResponseBody { status?: string; incomplete_details?: { reason?: string } | null; output?: OutputItem[]; usage?: ResponseUsage | null }
interface StreamEvent { type?: string; delta?: string; code?: string; message?: string; response?: ResponseBody & { error?: { code?: string; message?: string } | null } }

/** the conversation as the Responses API reads it, with nothing stored at OpenAI: its own items go back as it gave them */
function openAiInput(turns: AgentTurn[]): unknown[] {
  const out: unknown[] = [];
  for (const t of turns) {
    if (t.role === "user") {
      out.push(t.images?.length || t.pdfs?.length ? {
        role: "user",
        content: [
          ...(t.images ?? []).map((img) => ({ type: "input_image", image_url: `data:${img.mediaType};base64,${img.base64}` })),
          ...(t.pdfs ?? []).map((pdf) => ({ type: "input_file", filename: pdf.name, file_data: `data:application/pdf;base64,${pdf.base64}` })),
          { type: "input_text", text: t.text || "（沒有文字）" },
        ],
      } : { role: "user", content: t.text || "（沒有文字）" });
    } else if (t.role === "assistant") {
      if (Array.isArray(t.carry)) out.push(...(t.carry as unknown[]));
      else {
        if (t.text) out.push({ role: "assistant", content: t.text });
        for (const c of t.calls) out.push({ type: "function_call", call_id: c.id, name: c.name, arguments: JSON.stringify(c.input ?? {}) });
      }
    } else {
      for (const r of t.results) out.push({ type: "function_call_output", call_id: r.id, output: r.isError ? `錯誤：${r.content}` : r.content });
    }
  }
  return out;
}

/** OpenAI's input counts what came from its cache already */
const usageOf = (u: ResponseUsage): AgentUsage =>
  ({ inputTokens: u.input_tokens ?? 0, cachedTokens: u.input_tokens_details?.cached_tokens ?? 0, outputTokens: u.output_tokens ?? 0 });

/** the items of an answer that go back with the next step: its reasoning (encrypted, as nothing is stored), words, calls and searches */
const kept = (items: OutputItem[]) => items.filter((o) => ["reasoning", "message", "function_call", "web_search_call"].includes(o.type));

/**
 * AI 生成 with OpenAI's GPT models: the Responses API with plain fetch (nothing read from the environment), store:
 * false, and the reasoning items carried back encrypted. The tools are non-strict functions; the tools check their own
 * input. baseURL: only for tests and e2e (web/e2e/fake-openai.ts).
 */
export function createOpenAiAgent(opts: { baseURL?: string; retryMs?: number[] } = {}): AgentModel {
  const base = (opts.baseURL ?? OPENAI_API).replace(/\/$/, "");
  return {
    provider: "openai",
    async step(request, config, signal, onText) {
      const body = {
        model: config.model,
        instructions: request.system,
        input: openAiInput(request.turns),
        reasoning: { effort: config.effort },
        max_output_tokens: request.maxTokens,
        ...(request.tools.length || request.webSearch ? {
          tools: [
            ...request.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.schema, strict: false })),
            // OpenAI's own search: OpenAI searches the web, our server never does
            ...(request.webSearch ? [{ type: "web_search" }] : []),
          ],
          tool_choice: request.wordsOnly ? "none" : "auto",
        } : {}),
        include: ["reasoning.encrypted_content"],
        stream: true,
        store: false,
      };
      try {
        const res = await fetchRetried(`${base}/v1/responses`, {
          method: "POST", headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: callSignal(signal),
        }, opts.retryMs);
        if (!res.ok || !res.body) throw httpFailure("OpenAI", res.status, await res.text().catch(() => ""));
        let streamed = "";
        let final: ResponseBody | undefined;
        for await (const raw of sseData(res.body)) {
          const e = raw as StreamEvent;
          if (e.type === "response.output_text.delta" && typeof e.delta === "string") {
            streamed += e.delta;
            onText(e.delta);
          } else if (e.type === "response.completed" || e.type === "response.incomplete") {
            final = e.response;
          } else if (e.type === "response.failed" || e.type === "error") {
            const code = e.type === "error" ? e.code : e.response?.error?.code;
            const message = e.type === "error" ? e.message : e.response?.error?.message;
            throw new AgentModelError(code === "rate_limit_exceeded" ? "rate_limited" : "error", clipDetail([code, message].filter(Boolean).join("：") || "回答失敗"));
          }
        }
        if (!final) throw new AgentModelError("error", STOPPED_DETAIL);
        const output = final.output ?? [];
        const used = final.usage ? { usage: usageOf(final.usage) } : {};
        const parts = output.filter((o) => o.type === "message").flatMap((o) => o.content ?? []);
        const text = parts.filter((p) => p.type === "output_text").map((p) => p.text ?? "").join("") || streamed;
        const refused = parts.some((p) => p.type === "refusal") || (final.status === "incomplete" && final.incomplete_details?.reason === "content_filter");
        if (refused) return { text, calls: [], stop: "refused", why: "OpenAI 拒絕回答", ...used };
        if (final.status === "incomplete" && final.incomplete_details?.reason === "max_output_tokens") return { text, calls: [], stop: "cut_off", ...used };
        const calls = output.filter((o) => o.type === "function_call").map((o) => {
          let input: unknown = null;
          try { input = JSON.parse(o.arguments ?? "{}"); } catch { /* the tool says its input is wrong */ }
          return { id: o.call_id ?? o.id ?? "", name: o.name ?? "", input };
        });
        const searches = output.flatMap((o) => (o.type === "web_search_call" && typeof o.action?.query === "string" ? [o.action.query] : []));
        return { text, calls, carry: kept(output), stop: calls.length ? "tool" : "end", ...used, ...(searches.length ? { searches } : {}) };
      } catch (err) {
        if (signal.aborted) throw signal.reason ?? err;
        if (err instanceof AgentModelError) throw err;
        if (err instanceof ChatError) throw new AgentModelError(err.reason, err.detail);
        throw new AgentModelError("error", err instanceof Error ? clipDetail(err.message) : undefined);
      }
    },
  };
}
