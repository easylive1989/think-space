import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { gistBlocks } from "@think/shared";
import { FAKE_CLAUDE_KEY, startFakeClaude } from "../../web/e2e/fake-claude";
import { createClaudeBriefWriter } from "../src/infrastructure/ai/claude-brief";
import { BriefError } from "../src/application/brief-writer";
import { GIST_MAX_TOKENS, SECTIONS_SCHEMA, gistWindows, readSections, sectionsAsk, sectionsSystem } from "../src/domain/brief-sections";

const settings = { provider: "anthropic" as const, model: "claude-haiku-5-5", effort: "low", apiKey: FAKE_CLAUDE_KEY };
const closing: (() => Promise<void>)[] = [];
afterEach(async () => { await Promise.all(closing.splice(0).map((c) => c())); });

/** a Messages API that streams one answer and stops for `stop` */
async function stopsFor(stop: string, text: string): Promise<string> {
  const server: Server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      send("message_start", { type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } });
      send("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
      send("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
      send("content_block_stop", { type: "content_block_stop", index: 0 });
      send("message_delta", { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 64000, output_tokens_details: { thinking_tokens: 63990 } } });
      send("message_stop", { type: "message_stop" });
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  closing.push(() => new Promise((r) => server.close(() => r())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("AI 簡介 with Claude", () => {
  it("asks for 逐段大意 with its own budget, held to the schema, and its JSON answer is read", async () => {
    const fake = await startFakeClaude();
    closing.push(fake.close);
    const writer = createClaudeBriefWriter({ baseURL: fake.url });
    expect(writer.structured).toBe(true);
    const blocks = gistBlocks(Array.from({ length: 12 }, (_, i) => `**${i}:00** · 第 ${i} 段`).join("\n\n"));
    const [w] = gistWindows(blocks);
    const answer = await writer.write({ system: sectionsSystem(true), text: sectionsAsk("", { title: "一集" }, w!, 1), schema: SECTIONS_SCHEMA, maxTokens: GIST_MAX_TOKENS }, settings, new AbortController().signal, () => {});
    expect(fake.requests.at(-1)).toMatchObject({ max_tokens: GIST_MAX_TOKENS, output_config: { effort: "low", format: { type: "json_schema", schema: SECTIONS_SCHEMA } } });
    expect(readSections(answer, w!, blocks).map((p) => p.at)).toEqual(["0:00", "4:00", "8:00"]);
  });

  it("asks for a brief as before: no schema, its own budget", async () => {
    const fake = await startFakeClaude();
    closing.push(fake.close);
    await createClaudeBriefWriter({ baseURL: fake.url }).write({ system: "You write a short brief", text: "<article>Title: x</article>" }, settings, new AbortController().signal, () => {});
    const sent = fake.requests.at(-1);
    expect(sent.max_tokens).toBe(16_000);
    expect(sent.output_config.format).toBeUndefined();
  });

  it("does not take an answer cut off at max_tokens: it says so, with how much was thinking", async () => {
    const url = await stopsFor("max_tokens", '{"parts": [{"block": 1, "title": "開');
    const write = createClaudeBriefWriter({ baseURL: url }).write({ system: "s", text: "t" }, settings, new AbortController().signal, () => {});
    await expect(write).rejects.toBeInstanceOf(BriefError);
    await expect(write).rejects.toMatchObject({ reason: "error", message: "Claude stopped at max_tokens (64000 output tokens, 63990 of them thinking)" });
  });
});
