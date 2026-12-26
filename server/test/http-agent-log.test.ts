import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentJob } from "@think/shared";
import { makeApp, login } from "./helpers";
import { FakeImageMaker } from "./fakes/fake-image-maker";
import { createClaudeAgent } from "../src/infrastructure/ai/claude-agent";
import { AgentModelError, type AgentModel, type AgentStep } from "../src/application/agent-model";

// a failure in the log names its message, so it can be found in agent_jobs (docs/adr/0111-agent-log-and-connector-calls.md)
const KEY = "sk-ant-secret-1234567890";
const OPENAI = "sk-proj-secret-1234567890";
afterEach(() => { vi.restoreAllMocks(); });

async function failing(steps: (AgentStep | Error)[], imageMakers: FakeImageMaker[] = []) {
  const model: AgentModel = {
    provider: "anthropic",
    async step() {
      const next = steps.shift() ?? { text: "好", calls: [], stop: "end" as const };
      if (next instanceof Error) throw next;
      return next;
    },
  };
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const m = makeApp({ agentModels: [model], imageMakers });
  const cookie = await login(m.app);
  const a = m.services.reading.createArticle({ title: "秘密的標題", body: "秘密的內文" });
  const res = await m.app.request(`/api/articles/${a.id}/ai`, {
    method: "POST", headers: { cookie, "content-type": "application/json", "X-Think-Key-Anthropic": KEY, "X-Think-Key-OpenAI": OPENAI },
    body: JSON.stringify({ text: "秘密的問題", files: [] }),
  });
  const job = (await res.json()) as AgentJob;
  await m.services.agents.idle();
  return { job, lines: log.mock.calls.map((c) => c.join(" ")) };
}
const read: AgentStep = { text: "", calls: [{ id: "a", name: "read_article", input: {} }], stop: "tool" };

describe("an AI message's failure in the log", () => {
  it("names the message, where it was, its model and how far it got, never the key or the owner's words", async () => {
    const { job, lines } = await failing([read, new AgentModelError("error", `HTTP 500 for ${KEY}`)]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(new RegExp(`^AI 生成 failed: message ${job.id} \\(article, claude-[\\w.-]+, ask 2, 1 tool calls\\): HTTP 500 for `));
    expect(lines[0]).not.toContain(KEY);
    expect(lines[0]).not.toContain("秘密");
  });

  it("is there when the provider gave no reason", async () => {
    const { job, lines } = await failing([new AgentModelError("error")]);
    expect(lines).toEqual([expect.stringMatching(new RegExp(`message ${job.id} .*ask 1, 0 tool calls\\): no reason given$`))]);
  });

  it("names the message whose picture failed", async () => {
    const maker = new FakeImageMaker("openai");
    maker.make = async () => { throw new Error(`broke with ${OPENAI}`); };
    const { job, lines } = await failing([{ text: "", calls: [{ id: "a", name: "generate_image", input: { prompt: "貓" } }], stop: "tool" }], [maker]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`drawing failed: message ${job.id}: `);
    expect(lines[0]).not.toContain(OPENAI);
  });

  it("does not quote a tool call that Claude's SDK could not read", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      send("message_start", { message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } });
      send("content_block_start", { index: 0, content_block: { type: "tool_use", id: "t", name: "edit_article", input: {} } });
      send("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: '{"body": "秘密的日記 \\q"}' } });
      send("content_block_stop", { index: 0 });
      send("message_delta", { delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 1 } });
      send("message_stop", {});
      res.end();
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    try {
      const model = createClaudeAgent({ baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
      const err = await model.step({ system: "", turns: [{ role: "user", text: "hi" }], tools: [{ name: "edit_article", description: "", schema: { type: "object" } }], maxTokens: 10 },
        { provider: "anthropic", apiKey: KEY, model: "x", effort: "low" }, new AbortController().signal, () => {}).then(() => undefined, (e: AgentModelError) => e);
      expect(err?.detail).toContain("Unable to parse tool parameter JSON");
      expect(err?.detail).not.toContain("秘密");
    } finally {
      server.close();
    }
  });
});
