import { SpeechError, type SpeechToText } from "../../application/speech-to-text";

/** a piece of 20MB takes the service well under a minute; this is for a request that hangs */
const REQUEST_MS = 5 * 60_000;

/** how long the service asks to wait (retry-after, in seconds), when it says: as it says, the service decides whether to wait */
function retryAfter(res: Response): number | undefined {
  const s = Number(res.headers.get("retry-after"));
  return Number.isFinite(s) && s > 0 ? Math.min(s, 86_400) * 1000 : undefined;
}

async function failure(res: Response, name: string): Promise<SpeechError> {
  if (res.status === 401 || res.status === 403) return new SpeechError("invalid_key", `${name} HTTP ${res.status}`);
  if (res.status === 429) {
    // OpenAI says a spent account with a 429 too: waiting will not bring credit back
    const body = await res.json().catch(() => null) as { error?: { code?: unknown; type?: unknown } } | null;
    if (body?.error?.code === "insufficient_quota" || body?.error?.type === "insufficient_quota") {
      return new SpeechError("no_quota", `${name} HTTP 429 insufficient_quota`);
    }
    return new SpeechError("rate_limited", `${name} HTTP 429`, retryAfter(res));
  }
  // what the service said, for the server's log (its errors name the request, never the key)
  const body = await res.json().catch(() => null) as { error?: { message?: unknown } } | null;
  const said = typeof body?.error?.message === "string" ? `: ${body.error.message.slice(0, 300)}` : "";
  return new SpeechError("error", `${name} HTTP ${res.status}${said}`, undefined, res.status >= 500);
}

/**
 * OpenAI's speech to text API (Whisper), which Groq also speaks: the audio is sent, timed segments come back. base: the
 * API's root up to the version (…/v1); checkPath: a GET that answers only with a working key. The key is only ever
 * sent to the service, in the header.
 */
export function createWhisperSpeech(opts: { name: string; base: string; checkPath: (model: string) => string }): SpeechToText {
  const base = opts.base.replace(/\/$/, "");
  const { name } = opts;
  return {
    async check({ apiKey, model }) {
      let res: Response;
      try {
        res = await fetch(`${base}${opts.checkPath(model)}`, { headers: { authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15_000) });
      } catch {
        throw new SpeechError("error", `${name} did not answer`);
      }
      if (!res.ok) throw await failure(res, name);
    },

    async transcribe(piece, { apiKey, model }, signal) {
      const form = new FormData();
      form.set("file", new Blob([piece.bytes as Uint8Array<ArrayBuffer>], { type: piece.type }), piece.name);
      form.set("model", model);
      form.set("response_format", "verbose_json");
      form.append("timestamp_granularities[]", "segment");
      form.set("temperature", "0");
      let res: Response;
      try {
        res = await fetch(`${base}/audio/transcriptions`, {
          method: "POST", headers: { authorization: `Bearer ${apiKey}` }, body: form,
          signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_MS)]),
        });
      } catch (err) {
        if (signal.aborted) throw signal.reason;
        throw new SpeechError("error", `${name} did not answer: ${err instanceof Error ? err.name : "error"}`, undefined, true);
      }
      if (!res.ok) throw await failure(res, name);
      const body = await res.json().catch(() => null) as { segments?: { start?: unknown; end?: unknown; text?: unknown }[] } | null;
      if (!body || !Array.isArray(body.segments)) throw new SpeechError("error", `${name} answered without segments`);
      return body.segments.flatMap((s) => {
        const text = typeof s.text === "string" ? s.text.trim() : "";
        if (!text || typeof s.start !== "number" || !Number.isFinite(s.start)) return [];
        const end = typeof s.end === "number" && Number.isFinite(s.end) ? s.end : s.start;
        return [{ start: s.start, end, text }];
      });
    },
  };
}
