import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { claudeSeen, FAKE_SEARCH_TITLE, FAKE_SEARCH_URL, fakeAgentAnswer, isAgentAsk } from "./fake-agent";

/** the key the fake takes; any other gets 401, and FAKE_CLAUDE_BUSY_KEY a 429 */
export const FAKE_CLAUDE_KEY = "sk-ant-e2e-fake-key-0001";
export const FAKE_CLAUDE_BUSY_KEY = "sk-ant-e2e-busy-key-0002";

/**
 * A stand-in for the Claude Messages API (and models.retrieve), so tests and e2e never reach Anthropic: it "translates"
 * what it is asked by putting 譯： before each line of it (placeholders kept), streaming the answer as the API does. A
 * podcast's transcript is tidied by making each of its lines a paragraph.
 * delayMs: how long each answer takes, to watch progress. waitMs: how long AI 生成's 等一下 waits (fake-agent.ts).
 */
export async function startFakeClaude(opts: { delayMs?: number; waitMs?: number } = {}): Promise<{ url: string; requests: any[]; keys: string[]; close(): Promise<void> }> {
  const requests: any[] = [];
  /** articles whose brief was refused once already (簡介先拒絕) */
  const refused = new Set<string>();
  /** the key each message came with (the owner's browser keeps it; the server only passes it on) */
  const keys: string[] = [];
  const server: Server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", async () => {
      const key = req.headers["x-api-key"] ?? req.headers.authorization?.replace(/^Bearer /, "");
      const fail = (status: number, type: string) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify({ type: "error", error: { type, message: type } }));
      };
      if (key === FAKE_CLAUDE_BUSY_KEY) return fail(429, "rate_limit_error");
      // like a provider that says which key it refused: nothing of it may reach an answer of ours
      if (key !== FAKE_CLAUDE_KEY) {
        res.writeHead(401, { "content-type": "application/json" });
        return res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: `invalid x-api-key: ${key}` } }));
      }
      if (req.method === "GET" && req.url?.startsWith("/v1/models/")) {
        const id = decodeURIComponent(req.url.slice("/v1/models/".length).split("?")[0]!);
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ type: "model", id, display_name: id, created_at: "2026-10-01T00:00:00Z" }));
      }
      if (req.method !== "POST" || !req.url?.startsWith("/v1/messages")) return fail(404, "not_found_error");
      const body = JSON.parse(raw);
      requests.push(body);
      keys.push(String(key));
      // AI 生成: one step of the agent (fake-agent.ts): its words, then the tool it calls
      if (isAgentAsk(String(body.system ?? ""))) {
        const answer = fakeAgentAnswer(claudeSeen(body), opts.waitMs);
        if (answer.busy) return fail(429, "rate_limit_error");
        if (answer.delayMs) await new Promise((r) => setTimeout(r, answer.delayMs));
        if (res.destroyed) return;
        res.writeHead(200, { "content-type": "text/event-stream" });
        const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        send("message_start", { type: "message_start", message: {
          id: "msg_fake", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null,
          usage: { input_tokens: 10, cache_read_input_tokens: 4, output_tokens: 0 },
        } });
        let index = 0;
        if (answer.search) {
          const id = `srvtoolu_fake_${requests.length}`;
          send("content_block_start", { type: "content_block_start", index, content_block: { type: "server_tool_use", id, name: "web_search", input: {} } });
          send("content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify({ query: answer.search }) } });
          send("content_block_stop", { type: "content_block_stop", index });
          index++;
          send("content_block_start", { type: "content_block_start", index, content_block: { type: "web_search_tool_result", tool_use_id: id, content: [
            { type: "web_search_result", url: FAKE_SEARCH_URL, title: FAKE_SEARCH_TITLE, encrypted_content: "fake-encrypted", page_age: null },
          ] } });
          send("content_block_stop", { type: "content_block_stop", index });
          index++;
        }
        if (answer.text) {
          send("content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } });
          for (const piece of answer.text.match(/[\s\S]{1,8}/g) ?? []) send("content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text: piece } });
          send("content_block_stop", { type: "content_block_stop", index });
          index++;
        }
        for (const call of answer.calls) {
          send("content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: `toolu_fake_${requests.length}_${index}`, name: call.name, input: {} } });
          send("content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(call.input ?? {}) } });
          send("content_block_stop", { type: "content_block_stop", index });
          index++;
        }
        send("message_delta", { type: "message_delta", delta: { stop_reason: answer.calls.length ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 10 } });
        send("message_stop", { type: "message_stop" });
        return res.end();
      }
      const content = body.messages[0].content;
      const ask: string = typeof content === "string" ? content : content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
      // AI 簡介: streamed slowly when the article asks (簡介慢慢寫), refused the first time it asks (簡介先拒絕)
      // 逐段大意: a part every fourth block, refused the first time the article asks (大意先拒絕)
      const sections = isSectionsAsk(String(body.system ?? ""));
      if (isBriefAsk(String(body.system ?? "")) || sections) {
        const article = briefArticleOf(ask);
        const marker = sections ? FAKE_SECTIONS_REFUSE : FAKE_BRIEF_REFUSE;
        const refuse = article.includes(marker) && !refused.has(`${marker}${article}`);
        if (refuse) refused.add(`${marker}${article}`);
        // 逐段大意 asked with a schema (output_config.format) is answered in JSON, as the API holds a model to it
        const reply = refuse ? "" : sections ? fakeSectionsAnswer(ask, !!body.output_config?.format) : fakeBriefAnswer(ask);
        res.writeHead(200, { "content-type": "text/event-stream" });
        const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        send("message_start", { type: "message_start", message: {
          id: "msg_fake", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 0 },
        } });
        send("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
        const slow = article.includes(FAKE_BRIEF_SLOW);
        for (const piece of reply.match(/[\s\S]{1,6}/g) ?? []) {
          if (res.destroyed) return;
          send("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: piece } });
          if (slow) await new Promise((r) => setTimeout(r, 700));
        }
        send("content_block_stop", { type: "content_block_stop", index: 0 });
        send("message_delta", { type: "message_delta", delta: { stop_reason: refuse ? "refusal" : "end_turn", stop_sequence: null }, usage: { output_tokens: 10 } });
        send("message_stop", { type: "message_stop" });
        return res.end();
      }
      const reply = fakeTextAnswer(String(body.system ?? ""), ask);
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      send("message_start", { type: "message_start", message: {
        id: "msg_fake", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 0 },
      } });
      send("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
      send("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: reply } });
      send("content_block_stop", { type: "content_block_stop", index: 0 });
      send("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 10 } });
      send("message_stop", { type: "message_stop" });
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, requests, keys, close: () => new Promise((r) => server.close(() => r())) };
}

/** in an article: the brief is streamed a piece every 0.7 seconds, so it can be watched and stopped */
export const FAKE_BRIEF_SLOW = "簡介慢慢寫";
/** in an article: its first brief is refused */
export const FAKE_BRIEF_REFUSE = "簡介先拒絕";

/** in an article: its first 逐段大意 is refused (its brief kept) */
export const FAKE_SECTIONS_REFUSE = "大意先拒絕";
/** in an article: the gists' JSON numbers its parts with their times (31:12 as 3112), as a model did (2026-12-17) */
export const FAKE_SECTIONS_BY_TIME = "大意用時間編號";
/** 逐段大意's system prompt (server/src/domain/brief-sections.ts SECTIONS_SYSTEM) */
export const isSectionsAsk = (system: string) => system.startsWith("You split one article into parts");
/**
 * the parts of what it was asked with: one every fourth block given, its title the block's number and its gist the
 * block's first words, so a test sees which part goes where
 */
export function fakeSectionsAnswer(ask: string, json = false): string {
  const blocks = [...briefArticleOf(ask).matchAll(/^\[(\d+)\] (.*)$/gm)].filter((_, i) => i % 4 === 0);
  // 大意用時間編號: numbers the parts with their times (31:12 as 3112), as a model did (2026-12-17); the time is right
  const byTime = ask.includes(FAKE_SECTIONS_BY_TIME);
  if (json) return JSON.stringify({ parts: blocks.map(([, n, words]) => {
    const time = /^(\d+(?::\d{2}){1,2})/.exec(words!)?.[1] ?? "";
    return { block: byTime && time ? Number(time.replace(/:/g, "")) : Number(n), time, title: `第 ${n} 塊的小標`, gist: `這段從「${words!.slice(0, 12)}」開始。` };
  }) });
  return blocks.map(([, n, words]) => `${n} | 第 ${n} 塊的小標 | 這段從「${words!.slice(0, 12)}」開始。`).join("\n");
}

/** AI 簡介's system prompt (server/src/domain/brief.ts BRIEF_SYSTEM) */
export const isBriefAsk = (system: string) => system.startsWith("You write a short brief");
const between = (text: string, open: string, close: string) => {
  const from = text.indexOf(open);
  const to = text.lastIndexOf(close);
  return from < 0 || to < from ? "" : text.slice(from + open.length, to).trim();
};
/** what of a brief's ask is the article (inside <article>) */
const briefArticleOf = (ask: string) => between(ask, "<article>", "</article>");

/**
 * a brief made from what it was asked with, so that a test sees what was sent: the first line of the owner's prompt,
 * the article's title and source, and whether it had only a podcast's notes. Nothing inside <article> is followed.
 */
export function fakeBriefAnswer(ask: string): string {
  const prompt = between(ask, "<instructions>", "</instructions>");
  const article = briefArticleOf(ask);
  const title = /^Title: (.*)$/m.exec(article)?.[1] ?? "";
  const source = /^Source: (.*)$/m.exec(article)?.[1] ?? "";
  const notes = article.includes("only its show notes") ? "（只有節目說明）" : "";
  return [`這篇在講「${title}」${notes}。`, `- 照著：${prompt.split("\n")[0]}`, `- 來源：${source || "沒有"}`, "適合想快速了解的人，約 3 分鐘。"].join("\n");
}

/** what the fakes answer a translation (譯： before each line) or a podcast transcript to tidy (each line a paragraph) with */
export function fakeTextAnswer(system: string, ask: string): string {
  if (system.startsWith("You tidy part of a podcast")) return ask.slice(ask.indexOf("Transcript part:\n") + 17).split("\n").join("\n\n");
  const text = ask.startsWith("Translate this article title")
    ? ask.slice(ask.indexOf("\n\n") + 2)
    : ask.slice(ask.indexOf("Translate this part of it:\n\n") + "Translate this part of it:\n\n".length);
  // after a line's markdown marker (heading, list, quote), so the structure stays
  return text.split("\n").map((l) => (l.trim() ? l.replace(/^(\s*(?:#{1,6}\s+|[-*+]\s+|>\s*|\d+\.\s+)?)/, "$1譯：") : l)).join("\n");
}
