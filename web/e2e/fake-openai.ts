import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fakeBriefAnswer, fakeSectionsAnswer, fakeTextAnswer, isBriefAsk, isSectionsAsk } from "./fake-claude";
import { fakeAgentAnswer, isAgentAsk, openAiSeen } from "./fake-agent";
import type { FakeGroqRequest } from "./fake-groq";
import { FAKE_REFUSED_PICTURE, fakePicture, shapeOfSize } from "./fake-picture";

/** the key the fake takes; any other gets 401, FAKE_OPENAI_BUSY_KEY a 429, and FAKE_OPENAI_NO_QUOTA_KEY insufficient_quota (a 429 too) */
export const FAKE_OPENAI_KEY = "sk-proj-e2e-fake-key-0001";
export const FAKE_OPENAI_BUSY_KEY = "sk-proj-e2e-busy-key-0002";
export const FAKE_OPENAI_NO_QUOTA_KEY = "sk-proj-e2e-no-quota-key-0003";

/**
 * A stand-in for OpenAI's Responses API (and GET /v1/models/<id>), so tests and e2e never reach OpenAI. It answers
 * as the Claude fake does (fake-claude.ts): translations with 譯： before each line, transcripts a line a paragraph,
 * AI 生成 by fake-agent.ts; streamed as the API streams. Words with `寫太長` stop as if out
 * of room (max_output_tokens); `出錯` ends as a failed response. Speech to text (POST /v1/audio/transcriptions, whisper-1)
 * answers as the Groq fake does (fake-groq.ts): two sentences a piece, naming its size; what it was sent is in `speech`.
 * Pictures (POST /v1/images/generations, and /v1/images/edits with pictures to draw from, multipart) are
 * fake-picture.ts's, base64 as GPT Image answers; a description with 違規 is refused as moderation does (400
 * moderation_blocked); what was asked is in `images` (an edit's pictures as `image: [{ name, type, bytes }]`).
 */
export async function startFakeOpenAi(): Promise<{ url: string; requests: any[]; speech: FakeGroqRequest[]; images: any[]; close(): Promise<void> }> {
  const requests: any[] = [];
  const images: any[] = [];
  const speech: FakeGroqRequest[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (d: Buffer) => chunks.push(d));
    req.on("end", async () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const key = req.headers.authorization?.replace(/^Bearer /, "");
      const fail = (status: number, code: string) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: code, type: code, code } }));
      };
      if (key === FAKE_OPENAI_BUSY_KEY) return fail(429, "rate_limit_exceeded");
      // as a spent account is: it still lists models (so the key is kept), but every request for work is refused
      if (key === FAKE_OPENAI_NO_QUOTA_KEY && req.method !== "GET") return fail(429, "insufficient_quota");
      if (key !== FAKE_OPENAI_KEY && key !== FAKE_OPENAI_NO_QUOTA_KEY) return fail(401, "invalid_api_key");
      if (req.method === "GET" && req.url?.startsWith("/v1/models/")) {
        const id = decodeURIComponent(req.url.slice("/v1/models/".length).split("?")[0]!);
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ id, object: "model", created: 1_790_000_000, owned_by: "openai" }));
      }
      if (req.method === "POST" && req.url === "/v1/audio/transcriptions") {
        const form = await new Response(Buffer.concat(chunks), { headers: { "content-type": req.headers["content-type"] ?? "" } }).formData();
        const file = form.get("file") as File;
        const r: FakeGroqRequest = {
          model: String(form.get("model")), name: file.name, type: file.type, bytes: file.size,
          format: String(form.get("response_format")), granularities: form.getAll("timestamp_granularities[]").map(String),
        };
        speech.push(r);
        if (r.model !== "whisper-1") return fail(400, "invalid_model");
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ task: "transcribe", text: "", segments: [
          { id: 0, start: 0, end: 4.5, text: ` Piece of ${r.bytes} bytes starts.` },
          { id: 1, start: 10, end: 14, text: " And it goes on." },
        ] }));
      }
      if (req.method === "POST" && (req.url === "/v1/images/generations" || req.url === "/v1/images/edits")) {
        let body: any;
        let reference: Buffer | undefined;
        if (req.url === "/v1/images/edits") {
          const form = await new Response(Buffer.concat(chunks), { headers: { "content-type": req.headers["content-type"] ?? "" } }).formData();
          const files = form.getAll("image[]") as File[];
          body = {
            model: String(form.get("model")), prompt: String(form.get("prompt")), size: String(form.get("size")), n: Number(form.get("n")),
            image: files.map((f) => ({ name: f.name, type: f.type, bytes: f.size })),
          };
          if (!files.length) return fail(400, "missing_image");
          reference = Buffer.from(await files[0]!.arrayBuffer());
        } else {
          body = JSON.parse(raw);
        }
        images.push(body);
        if (String(body.prompt).includes(FAKE_REFUSED_PICTURE)) {
          res.writeHead(400, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: { message: "Your request was rejected by the safety system.", type: "image_generation_user_error", code: "moderation_blocked" } }));
        }
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ created: 1_790_000_000, data: [{ b64_json: await fakePicture(String(body.prompt), shapeOfSize(String(body.size)), reference) }] }));
      }
      if (req.method !== "POST" || req.url !== "/v1/responses") return fail(404, "not_found");
      const body = JSON.parse(raw);
      requests.push(body);
      // AI 生成: one step of the agent (fake-agent.ts), its calls as function_call items
      if (isAgentAsk(String(body.instructions ?? ""))) {
        const answer = fakeAgentAnswer(openAiSeen(body));
        if (answer.busy) return fail(429, "rate_limit_exceeded");
        if (answer.delayMs) await new Promise((r) => setTimeout(r, answer.delayMs));
        if (res.destroyed) return;
        const output: any[] = [{ type: "reasoning", id: `rs_fake_${requests.length}`, summary: [], encrypted_content: "fake-encrypted" }];
        if (answer.search) output.push({ type: "web_search_call", id: `ws_fake_${requests.length}`, status: "completed", action: { type: "search", query: answer.search } });
        if (answer.text) output.push({ type: "message", id: "msg_fake", role: "assistant", status: "completed", content: [{ type: "output_text", text: answer.text, annotations: [] }] });
        answer.calls.forEach((c, i) => output.push({ type: "function_call", id: `fc_fake_${requests.length}_${i}`, call_id: `call_fake_${requests.length}_${i}`, name: c.name, arguments: JSON.stringify(c.input ?? {}), status: "completed" }));
        res.writeHead(200, { "content-type": "text/event-stream" });
        const send = (data: Record<string, unknown>) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
        send({ type: "response.created", response: { id: "resp_fake", status: "in_progress", output: [] } });
        for (let i = 0; i < answer.text.length; i += 8) send({ type: "response.output_text.delta", item_id: "msg_fake", output_index: 1, content_index: 0, delta: answer.text.slice(i, i + 8) });
        send({ type: "response.completed", response: {
          id: "resp_fake", status: "completed", incomplete_details: null, output,
          usage: { input_tokens: 14, input_tokens_details: { cached_tokens: 4 }, output_tokens: 10, total_tokens: 24 },
        } });
        return void res.end();
      }
      const last = body.input.at(-1);
      const said: string = typeof last.content === "string" ? last.content : last.content.filter((c: any) => c.type === "input_text").map((c: any) => c.text).join("");
      const output: any[] = [];
      const text = isSectionsAsk(String(body.instructions ?? "")) ? fakeSectionsAnswer(said)
        : isBriefAsk(String(body.instructions ?? "")) ? `GPT：${fakeBriefAnswer(said)}` : fakeTextAnswer(String(body.instructions ?? ""), said);
      const cutOff = said.includes("寫太長");
      output.unshift({ type: "message", id: "msg_fake", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] });
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (data: Record<string, unknown>) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
      send({ type: "response.created", response: { id: "resp_fake", status: "in_progress", output: [] } });
      for (let i = 0; i < text.length; i += 20) send({ type: "response.output_text.delta", item_id: "msg_fake", output_index: 0, content_index: 0, delta: text.slice(i, i + 20) });
      if (said.includes("出錯")) {
        send({ type: "response.failed", response: { id: "resp_fake", status: "failed", error: { code: "server_error", message: "The server had an error while processing your request." }, output: [] } });
        return void res.end();
      }
      send(cutOff
        ? { type: "response.incomplete", response: { id: "resp_fake", status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output } }
        : { type: "response.completed", response: { id: "resp_fake", status: "completed", incomplete_details: null, output } });
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, requests, speech, images, close: () => new Promise((r) => server.close(() => r())) };
}
