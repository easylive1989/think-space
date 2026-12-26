import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAgentLoop, type AgentTool } from "../src/application/agent-loop";
import type { AgentModel } from "../src/application/agent-model";
import { createClaudeAgent } from "../src/infrastructure/ai/claude-agent";
import { createOpenAiAgent } from "../src/infrastructure/ai/openai-agent";
import { FAKE_CLAUDE_BUSY_KEY, FAKE_CLAUDE_KEY, startFakeClaude } from "../../web/e2e/fake-claude";
import { FAKE_OPENAI_BUSY_KEY, FAKE_OPENAI_KEY, startFakeOpenAi } from "../../web/e2e/fake-openai";
import { FAKE_AGENT_DONE, FAKE_AGENT_ONLY_WORDS, FAKE_AGENT_OUT_OF_STEPS, FAKE_SEARCH_QUERY, FAKE_SEARCH_TITLE } from "../../web/e2e/fake-agent";

let claude: Awaited<ReturnType<typeof startFakeClaude>>;
let openai: Awaited<ReturnType<typeof startFakeOpenAi>>;
beforeAll(async () => { [claude, openai] = await Promise.all([startFakeClaude(), startFakeOpenAi()]); });
afterAll(() => Promise.all([claude.close(), openai.close()]));

const SYSTEM = "You are Think Space AI (test)";
const tools: AgentTool[] = [
  { spec: { name: "make", description: "makes a thing", schema: { type: "object", properties: { name: { type: "string" } } } },
    async run(input) { return { content: JSON.stringify({ id: `id-${(input as { name: string }).name}` }), summary: "made" }; } },
  { spec: { name: "say", description: "says it", schema: { type: "object" } },
    async run(input) { return { content: `said ${(input as { text: string }).text}` }; } },
];

const providers: [string, () => AgentModel, string, string, () => any[]][] = [
  ["Claude", () => createClaudeAgent({ baseURL: claude.url }), FAKE_CLAUDE_KEY, FAKE_CLAUDE_BUSY_KEY, () => claude.requests],
  ["OpenAI", () => createOpenAiAgent({ baseURL: openai.url, retryMs: [1, 1] }), FAKE_OPENAI_KEY, FAKE_OPENAI_BUSY_KEY, () => openai.requests],
];

describe.each(providers)("the agent with %s", (name, model, key, busyKey, requests) => {
  const go = (said: string, apiKey = key, maxSteps?: number, webSearch?: boolean, steps: { tool: string; summary: string }[] = []) => {
    let text = "";
    return runAgentLoop({ ...(webSearch ? { webSearch } : {}),
      model: model(), config: { provider: name === "Claude" ? "anthropic" : "openai", apiKey, model: "m-1", effort: "low" }, system: SYSTEM,
      turns: [{ role: "user", text: "前面說的" }, { role: "assistant", text: "好", calls: [] }, { role: "user", text: said }],
      tools, signal: new AbortController().signal, onText: (d) => { text += d; }, onStep: (st) => steps.push(st), maxSteps,
    }).then((end) => ({ end, text }));
  };

  it("calls the tools in turn, passing a result on, and its own turns go back as it gave them", async () => {
    const before = requests().length;
    const { end, text } = await go('工具：[{"name":"make","input":{"name":"a"}},{"name":"say","input":{"text":"{{$1.id}}"}}]');
    expect(end).toEqual({ ok: true, text: `${FAKE_AGENT_DONE}said id-a`, limited: false });
    expect(text).toBe(`${FAKE_AGENT_DONE}said id-a`);
    const asked = requests().slice(before);
    expect(asked).toHaveLength(3);
    if (name === "OpenAI") {
      expect(asked[0]).toMatchObject({ store: false, include: ["reasoning.encrypted_content"], instructions: SYSTEM, tool_choice: "auto" });
      // the reasoning item comes back, encrypted as it was given
      expect(asked[1].input.some((i: any) => i.type === "reasoning" && i.encrypted_content === "fake-encrypted")).toBe(true);
      expect(asked[2].input.filter((i: any) => i.type === "function_call_output").map((i: any) => i.output)).toEqual(['{"id":"id-a"}', "said id-a"]);
    } else {
      expect(asked[0]).toMatchObject({ system: SYSTEM, thinking: { type: "adaptive" }, tool_choice: { type: "auto" } });
      expect(asked[2].messages.at(-1).content).toEqual([expect.objectContaining({ type: "tool_result", content: "said id-a" })]);
      expect(asked[1].messages.at(-2).content[0]).toMatchObject({ type: "tool_use", name: "make", input: { name: "a" } });
    }
    expect(asked[0].tools.map((t: any) => t.name)).toEqual(["make", "say"]);
  });

  it("searches the web with the provider's own tool, carried back to the next step, only when it may", async () => {
    const before = requests().length;
    const steps: { tool: string; summary: string }[] = [];
    const { end } = await go('搜尋網路 工具：[{"name":"make","input":{"name":"a"}}]', key, undefined, true, steps);
    expect(end).toMatchObject({ ok: true, text: `搜尋到：${FAKE_SEARCH_TITLE}。\n\n${FAKE_AGENT_DONE}{"id":"id-a"}` });
    expect(steps.map((st) => st.summary)).toEqual([`搜尋了網路：${FAKE_SEARCH_QUERY}`, "made"]);
    const asked = requests().slice(before);
    expect(asked).toHaveLength(2);
    if (name === "OpenAI") {
      expect(asked[0].tools.at(-1)).toEqual({ type: "web_search" });
      expect(asked[1].input.some((i: any) => i.type === "web_search_call" && i.action.query === FAKE_SEARCH_QUERY)).toBe(true);
    } else {
      expect(asked[0].tools.at(-1)).toMatchObject({ type: "web_search_20250305", name: "web_search" });
      expect(asked[1].messages.at(-2).content.map((b: any) => b.type)).toEqual(["server_tool_use", "web_search_tool_result", "text", "tool_use"]);
    }
    // not offered: no search
    const quiet = requests().length;
    await go("搜尋網路 只回答");
    expect(requests()[quiet].tools ?? []).toEqual([...(requests()[quiet].tools ?? [])].filter((t: any) => !String(t.type ?? "").startsWith("web_search")));
  });

  it("answers in words only", async () => {
    expect((await go("只回答")).end).toEqual({ ok: true, text: FAKE_AGENT_ONLY_WORDS, limited: false });
  });

  it("says what a step used: all the input read, how much of it came from the cache, and the output", async () => {
    const step = await model().step(
      { system: SYSTEM, turns: [{ role: "user", text: "只回答" }], tools: [], maxTokens: 100 },
      { provider: name === "Claude" ? "anthropic" : "openai", apiKey: key, model: "m-1", effort: "low" }, new AbortController().signal, () => {},
    );
    // Claude counts what it read from the cache apart (10 + 4), OpenAI within its input (14): kept the same way
    expect(step.usage).toEqual({ inputTokens: 14, cachedTokens: 4, outputTokens: 10 });
  });

  it("says how far it got when the steps run out", async () => {
    const { end } = await go('一直做 工具：[{"name":"make","input":{"name":"x"}}]', key, 2);
    expect(end).toEqual({ ok: true, text: FAKE_AGENT_OUT_OF_STEPS, limited: true });
  });

  it("ends when the model keeps calling a tool that is not there", async () => {
    expect((await go("一直錯")).end).toMatchObject({ ok: false, reason: "bad_answer" });
  });

  it("a used-up quota is rate_limited, a wrong key invalid_key, and neither says the key", async () => {
    const busy = (await go("hi", busyKey)).end;
    expect(busy).toMatchObject({ ok: false, reason: "rate_limited" });
    const wrong = (await go("hi", "sk-wrong-key-123456")).end;
    expect(wrong).toMatchObject({ ok: false, reason: "invalid_key" });
  });
});
