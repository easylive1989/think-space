import type { AiProvider } from "@think/shared";
import type { TranscriptOrganizer } from "../../application/transcript-organizer";
import { TranslateError, type Translator } from "../../application/translator";
import { BriefError, type BriefWriter } from "../../application/brief-writer";
import { ORGANIZE_SYSTEM } from "./claude-organizer";
import { TRANSLATE_SYSTEM } from "./claude-translator";

/**
 * One request to a provider's chat API (OpenAI), whatever its wire format: what AI 翻譯 and the transcript
 * organizer need from a model, so each provider is one ChatClient (docs/superpowers/specs/2026-11-07-multi-provider-ai-design.md).
 * Claude keeps its own adapters (the Anthropic SDK, with its refusal fallback).
 */
interface ChatCall {
  apiKey: string;
  model: string;
  effort: string;
  system: string;
  messages: { role: "user" | "assistant"; text: string }[];
  maxTokens: number;
}

/** cut_off: it ran out of room; refused: it would not answer (why: the provider's own reason, when it gave one) */
export interface ChatResult { text: string; stop: "end" | "cut_off" | "refused"; why?: string }

export interface ChatClient {
  provider: AiProvider;
  /** resolves when the key can use the model; throws ChatError */
  check(apiKey: string, model: string): Promise<void>;
  /** the model's answer, its words streamed to onText as they come; throws ChatError, or the signal's reason once aborted */
  chat(call: ChatCall, signal: AbortSignal, onText?: (delta: string) => void): Promise<ChatResult>;
}

/**
 * what went wrong, without the key or the request in it; detail: why, in the provider's own words (shown to the
 * owner, so a failure says more than "try again")
 */
export class ChatError extends Error {
  constructor(public reason: "invalid_key" | "rate_limited" | "error", message: string, public detail?: string) {
    super(message);
  }
}

const DETAIL_MAX = 300;
export const clipDetail = (s: string) => (s.length > DETAIL_MAX ? `${s.slice(0, DETAIL_MAX)}…` : s);

/**
 * A failed HTTP answer in the provider's own words: "HTTP 503 UNAVAILABLE：The model is overloaded." Reads the error
 * body each provider sends ({ error: { status | code | type, message } }); a body it cannot read leaves only the status.
 */
export function httpDetail(status: number, body = ""): string {
  let code: unknown;
  let message: unknown;
  try {
    const e = (JSON.parse(body) as { error?: Record<string, unknown> }).error;
    code = e?.status ?? e?.code ?? e?.type;
    message = e?.message;
  } catch {
    // not JSON: the status alone
  }
  const what = typeof code === "string" && code ? ` ${code}` : "";
  const words = typeof message === "string" && message.trim() ? `：${message.trim()}` : "";
  return clipDetail(`HTTP ${status}${what}${words}`);
}

/** a failed HTTP answer as a ChatError: 401 and 403 are the key, 429 the quota */
export function httpFailure(provider: string, status: number, body?: string): ChatError {
  const detail = httpDetail(status, body);
  if (status === 401 || status === 403) return new ChatError("invalid_key", `${provider}: invalid key`, detail);
  if (status === 429) return new ChatError("rate_limited", `${provider}: rate limited`, detail);
  return new ChatError("error", `${provider} HTTP ${status}`, detail);
}

/** what an answer that ended without saying how is told as */
export const STOPPED_DETAIL = "回答中途斷了（沒有說怎麼結束）";

/** how long to wait before asking again after a 429 or a server error, as the Anthropic SDK does for Claude */
const RETRY_MS = [1_000, 4_000];
const RETRIED = new Set([429, 500, 502, 503, 504]);

/** fetch, asked again twice (after 1 and 4 seconds) when the provider is busy or failed on its side */
export async function fetchRetried(url: string, init: RequestInit & { signal: AbortSignal }, wait = RETRY_MS): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, init);
    if (res.ok || !RETRIED.has(res.status) || attempt >= wait.length) return res;
    await res.body?.cancel();
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, wait[attempt]);
      init.signal.addEventListener("abort", () => { clearTimeout(t); reject(init.signal.reason); }, { once: true });
    });
  }
}

/** no answer is waited on longer than this, so a stuck connection does not hold a translation forever */
const CALL_LIMIT_MS = 10 * 60_000;
export const callSignal = (signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(CALL_LIMIT_MS)]);

/** each `data:` payload of a server-sent event stream, parsed as JSON (a line that is not is skipped) */
export async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  const flush = function* () {
    if (!data.length) return;
    const text = data.join("\n");
    data = [];
    if (text === "[DONE]") return;
    try {
      yield JSON.parse(text) as unknown;
    } catch {
      // not JSON: nothing to read
    }
  };
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).replace(/\r$/, "");
      buffer = buffer.slice(nl + 1);
      if (line === "") yield* flush();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
  }
  if (buffer.startsWith("data:")) data.push(buffer.slice(5).replace(/^ /, ""));
  yield* flush();
}

const abortedOr = (err: unknown, signal: AbortSignal) => (signal.aborted ? signal.reason ?? err : undefined);

/** AI 翻譯 through a provider's chat API: the same rules and asks as Claude's */
export function chatTranslator(client: ChatClient): Translator {
  return {
    provider: client.provider,
    async check(s) {
      try {
        await client.check(s.apiKey, s.model);
      } catch (err) {
        throw new TranslateError(err instanceof ChatError && err.reason === "invalid_key" ? "invalid_key" : "error", "could not check the key");
      }
    },
    async translate(part, s, signal) {
      const ask = part.kind === "title"
        ? `Translate this article title. Output only the translated title, on one line.\n\n${part.text}`
        : `The article is titled: ${part.articleTitle}\n\nTranslate this part of it:\n\n${part.text}`;
      let result: ChatResult;
      try {
        result = await client.chat({ ...s, system: TRANSLATE_SYSTEM, messages: [{ role: "user", text: ask }], maxTokens: 32_000 }, signal);
      } catch (err) {
        throw abortedOr(err, signal)
          ?? (err instanceof ChatError && err.reason !== "error" ? new TranslateError(err.reason, err.reason) : new TranslateError("error", "翻譯失敗，請再試一次。"));
      }
      if (result.stop === "refused") throw new TranslateError("refused", "refused");
      if (result.stop === "cut_off") throw new TranslateError("cut_off", "cut off");
      if (!result.text.trim()) throw new TranslateError("error", "翻譯失敗，請再試一次。");
      return result.text;
    },
  };
}

/** Podcast transcripts tidied through a provider's chat API: the same rules as Claude's */
export function chatOrganizer(client: ChatClient): TranscriptOrganizer {
  return {
    provider: client.provider,
    async organize(episode, lines, s, signal) {
      const about = `Episode title: ${episode.title}\n\nShow notes:\n${episode.notes.slice(0, 6000) || "(none)"}`;
      const result = await client.chat({ ...s, system: ORGANIZE_SYSTEM, messages: [{ role: "user", text: `${about}\n\nTranscript part:\n${lines}` }], maxTokens: 32_000 }, signal);
      if (result.stop !== "end") throw new Error(`stopped: ${result.stop}`);
      return result.text;
    },
  };
}

/** AI 簡介 through a provider's chat API, its words streamed as they come */
export function chatBriefWriter(client: ChatClient): BriefWriter {
  return {
    provider: client.provider,
    async write(ask, s, signal, onText) {
      let result: ChatResult;
      try {
        result = await client.chat({ ...s, system: ask.system, messages: [{ role: "user", text: ask.text }], maxTokens: ask.maxTokens ?? 16_000 }, signal, onText);
      } catch (err) {
        throw abortedOr(err, signal)
          ?? (err instanceof ChatError && err.reason !== "error" ? new BriefError(err.reason, err.reason)
            : new BriefError("error", err instanceof ChatError && err.detail ? `${client.provider}: ${err.detail}` : "簡介沒有寫好，請再試一次。"));
      }
      if (result.stop === "refused") throw new BriefError("refused", "refused");
      // ran out of room: the answer is cut short, so not read
      if (result.stop === "cut_off") throw new BriefError("error", `${client.provider}: the answer was cut off (max output tokens)`);
      return result.text;
    },
  };
}
