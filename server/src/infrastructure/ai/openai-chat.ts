import { callSignal, ChatError, clipDetail, fetchRetried, httpFailure, sseData, STOPPED_DETAIL, type ChatClient, type ChatResult } from "./chat";

const OPENAI_API = "https://api.openai.com";

/* the parts of the Responses API's stream read here */
interface OutputItem {
  type: string;
  content?: { type: string; text?: string; refusal?: string }[];
}
interface ResponseBody { status?: string; incomplete_details?: { reason?: string } | null; output?: OutputItem[] }
interface StreamEvent { type?: string; delta?: string; code?: string; message?: string; response?: ResponseBody & { error?: { code?: string; message?: string } | null } }

/**
 * OpenAI's GPT models through the Responses API, with plain fetch (no SDK, so nothing is read from the environment):
 * the key is the owner's and goes nowhere else (not into errors or logs).
 * baseURL: only for tests and e2e (web/e2e/fake-openai.ts); production leaves it unset.
 */
export function createOpenAiChat(opts: { baseURL?: string; /** waits before asking again (tests make them short) */ retryMs?: number[] } = {}): ChatClient {
  const base = (opts.baseURL ?? OPENAI_API).replace(/\/$/, "");
  const headers = (apiKey: string) => ({ authorization: `Bearer ${apiKey}`, "content-type": "application/json" });
  return {
    provider: "openai",
    async check(apiKey, model) {
      let res: Response;
      try {
        res = await fetch(`${base}/v1/models/${encodeURIComponent(model)}`, { headers: headers(apiKey), signal: AbortSignal.timeout(20_000) });
      } catch {
        throw new ChatError("error", "OpenAI: no answer");
      }
      if (res.status === 404) throw new ChatError("invalid_key", "OpenAI: no such model for this key", `找不到 ${model} 這個模型（HTTP 404）`);
      if (!res.ok) throw httpFailure("OpenAI", res.status, await res.text().catch(() => ""));
    },
    async chat(call, signal, onText) {
      const body = {
        model: call.model,
        instructions: call.system,
        input: call.messages.map((m) => ({ role: m.role, content: m.text })),
        reasoning: { effort: call.effort },
        max_output_tokens: call.maxTokens,
        stream: true,
        store: false,
      };
      const res = await fetchRetried(`${base}/v1/responses`, { method: "POST", headers: headers(call.apiKey), body: JSON.stringify(body), signal: callSignal(signal) }, opts.retryMs);
      if (!res.ok || !res.body) throw httpFailure("OpenAI", res.status, await res.text().catch(() => ""));
      let streamed = "";
      let final: ResponseBody | undefined;
      for await (const raw of sseData(res.body)) {
        const e = raw as StreamEvent;
        if (e.type === "response.output_text.delta" && typeof e.delta === "string") {
          streamed += e.delta;
          onText?.(e.delta);
        } else if (e.type === "response.completed" || e.type === "response.incomplete") {
          final = e.response;
        } else if (e.type === "response.failed" || e.type === "error") {
          // a failed response says why in response.error, an error event at its top
          const code = e.type === "error" ? e.code : e.response?.error?.code;
          const message = e.type === "error" ? e.message : e.response?.error?.message;
          const detail = clipDetail([code, message].filter(Boolean).join("：") || "回答失敗");
          throw new ChatError(code === "rate_limit_exceeded" ? "rate_limited" : "error", "OpenAI: the answer failed", detail);
        }
      }
      if (!final) throw new ChatError("error", "OpenAI: the answer stopped", STOPPED_DETAIL);
      return readResponse(final, streamed);
    },
  };
}

function readResponse(r: ResponseBody, streamed: string): ChatResult {
  const output = r.output ?? [];
  const parts = output.filter((o) => o.type === "message").flatMap((o) => o.content ?? []);
  const text = parts.filter((p) => p.type === "output_text").map((p) => p.text ?? "").join("") || streamed;
  const cutOff = r.status === "incomplete" && r.incomplete_details?.reason === "max_output_tokens";
  const refused = parts.some((p) => p.type === "refusal") || (r.status === "incomplete" && r.incomplete_details?.reason === "content_filter");
  return {
    text, stop: refused ? "refused" : cutOff ? "cut_off" : "end",
    ...(refused ? { why: r.status === "incomplete" ? `OpenAI 擋下了這個要求（${r.incomplete_details?.reason}）` : "OpenAI 拒絕回答" } : {}),
  };
}
