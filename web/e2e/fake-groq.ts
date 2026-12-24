import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/** the key the fake takes; any other gets 401, and FAKE_GROQ_BUSY_KEY a 429 */
export const FAKE_GROQ_KEY = "gsk_e2e_fake_key_000000000001";
export const FAKE_GROQ_BUSY_KEY = "gsk_e2e_busy_key_000000000002";

export interface FakeGroqRequest { model: string; name: string; type: string; bytes: number; format: string; granularities: string[] }

/**
 * A stand-in for Groq's speech to text (and its model list), so tests and e2e never reach Groq. Each piece of audio
 * "says" two sentences: at 0s and at 10s from the piece's start, naming the piece's size so a test can tell them apart.
 * answer: what to say instead; status: an error status to answer with instead (with Groq's error body).
 */
export async function startFakeGroq(opts: {
  delayMs?: number; answer?: (r: FakeGroqRequest, n: number) => unknown; status?: (r: FakeGroqRequest, n: number) => number | undefined;
} = {}): Promise<{
  url: string; requests: FakeGroqRequest[]; close(): Promise<void>;
}> {
  const requests: FakeGroqRequest[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (d: Buffer) => chunks.push(d));
    req.on("end", async () => {
      const key = req.headers.authorization?.replace(/^Bearer /, "");
      const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(body));
      };
      if (key === FAKE_GROQ_BUSY_KEY) return send(429, { error: { message: "rate limited" } }, { "retry-after": "1" });
      if (key !== FAKE_GROQ_KEY) return send(401, { error: { message: "Invalid API Key" } });
      if (req.method === "GET" && req.url === "/models") return send(200, { object: "list", data: [{ id: "whisper-large-v3" }] });
      if (req.method !== "POST" || req.url !== "/audio/transcriptions") return send(404, { error: { message: "not found" } });
      const form = await new Response(Buffer.concat(chunks), { headers: { "content-type": req.headers["content-type"] ?? "" } }).formData();
      const file = form.get("file") as File;
      const r: FakeGroqRequest = {
        model: String(form.get("model")), name: file.name, type: file.type, bytes: file.size,
        format: String(form.get("response_format")), granularities: form.getAll("timestamp_granularities[]").map(String),
      };
      const n = requests.push(r) - 1;
      if (opts.delayMs) await new Promise((done) => setTimeout(done, opts.delayMs));
      const status = opts.status?.(r, n);
      if (status) return send(status, { error: { message: "Request Entity Too Large", type: "invalid_request_error" } });
      send(200, opts.answer?.(r, n) ?? { text: "", segments: [
        { id: 0, start: 0, end: 4.5, text: ` Piece of ${r.bytes} bytes starts.` },
        { id: 1, start: 10, end: 14, text: " And it goes on." },
      ] });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, requests, close: () => new Promise((r) => server.close(() => r())) };
}
