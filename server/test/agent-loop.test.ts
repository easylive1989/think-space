import { describe, expect, it } from "vitest";
import { AgentModelError, type AgentModel, type AgentStep, type AgentStepRequest } from "../src/application/agent-model";
import { BAD_CALLS_IN_A_ROW, OUT_OF_STEPS, runAgentLoop, type AgentTool, type LoopStep } from "../src/application/agent-loop";

const config = { provider: "anthropic" as const, apiKey: "k", model: "m", effort: "low" };

/** a model that answers each step from a list, and keeps what it was asked */
function scripted(steps: (AgentStep | ((r: AgentStepRequest) => AgentStep) | Error)[]): AgentModel & { asked: AgentStepRequest[] } {
  const asked: AgentStepRequest[] = [];
  return {
    provider: "anthropic",
    asked,
    async step(request, _config, _signal, onText) {
      asked.push(structuredClone(request));
      const next = steps.shift() ?? { text: "end", calls: [], stop: "end" as const };
      if (next instanceof Error) throw next;
      const answer = typeof next === "function" ? next(request) : next;
      if (answer.text) onText(answer.text);
      return answer;
    },
  };
}

const echo: AgentTool = {
  spec: { name: "echo", description: "says it back", schema: { type: "object" } },
  async run(input) {
    const said = (input as { say?: unknown })?.say;
    if (typeof said !== "string") return { content: "say 要是字串", isError: true, summary: "echo 失敗" };
    return { content: said, summary: `echo ${said}` };
  },
};

const call = (id: string, name: string, input: unknown): AgentStep => ({ text: "", calls: [{ id, name, input }], stop: "tool" });

async function run(model: AgentModel, opts: { maxSteps?: number; signal?: AbortSignal; tools?: AgentTool[] } = {}) {
  let text = "";
  const steps: LoopStep[] = [];
  const end = await runAgentLoop({
    model, config, system: "sys", turns: [{ role: "user", text: "hi" }], tools: opts.tools ?? [echo],
    signal: opts.signal ?? new AbortController().signal, onText: (d) => { text += d; }, onStep: (s) => steps.push(s), maxSteps: opts.maxSteps,
  });
  return { end, text, steps };
}

describe("the agent's loop", () => {
  it("runs the tools it calls and gives the results back until it calls none", async () => {
    const model = scripted([
      { text: "先看看", calls: [{ id: "a", name: "echo", input: { say: "one" } }], carry: ["kept"], stop: "tool" },
      call("b", "echo", { say: "two" }),
      { text: "好了", calls: [], stop: "end" },
    ]);
    const { end, text, steps } = await run(model);
    expect(end).toEqual({ ok: true, text: "先看看\n\n好了", limited: false });
    expect(text).toBe("先看看\n\n好了");
    expect(steps).toEqual([{ tool: "echo", summary: "echo one", ok: true }, { tool: "echo", summary: "echo two", ok: true }]);
    expect(model.asked[1]!.turns).toEqual([
      { role: "user", text: "hi" },
      { role: "assistant", text: "先看看", calls: [{ id: "a", name: "echo", input: { say: "one" } }], carry: ["kept"] },
      { role: "tool", results: [{ id: "a", content: "one" }] },
    ]);
    expect(model.asked[0]!.tools.map((t) => t.name)).toEqual(["echo"]);
  });

  it("tells the model a tool is not there, and lets it go on", async () => {
    const model = scripted([call("a", "nope", {}), { text: "抱歉", calls: [], stop: "end" }]);
    const { end, steps } = await run(model);
    expect(end.ok).toBe(true);
    expect(steps[0]).toMatchObject({ tool: "nope", ok: false });
    expect(model.asked[1]!.turns.at(-1)).toEqual({ role: "tool", results: [{ id: "a", content: "沒有「nope」這個工具。", isError: true }] });
  });

  it(`ends after the same tool fails ${BAD_CALLS_IN_A_ROW} times running`, async () => {
    const model = scripted(Array.from({ length: 10 }, (_, i) => call(`c${i}`, "echo", {})));
    const { end, steps } = await run(model);
    expect(end).toMatchObject({ ok: false, reason: "bad_answer" });
    expect(steps).toHaveLength(BAD_CALLS_IN_A_ROW);
  });

  it("a call that works in between starts the count again", async () => {
    const model = scripted([call("a", "echo", {}), call("b", "echo", {}), call("c", "echo", { say: "ok" }), call("d", "echo", {}), call("e", "echo", {}), { text: "done", calls: [], stop: "end" }]);
    expect((await run(model)).end.ok).toBe(true);
  });

  it("at the last step asks how far it got, its tools named and none of them to be called", async () => {
    const model = scripted([call("a", "echo", { say: "1" }), call("b", "echo", { say: "2" }), { text: "做到第二步", calls: [], stop: "end" }]);
    const { end } = await run(model, { maxSteps: 2 });
    expect(end).toEqual({ ok: true, text: "做到第二步", limited: true });
    const last = model.asked.at(-1)!;
    expect(last.tools).toEqual(model.asked[0]!.tools);
    expect(last.wordsOnly).toBe(true);
    expect(model.asked[0]!.wordsOnly).toBeUndefined();
    expect(last.turns.at(-1)).toEqual({ role: "user", text: OUT_OF_STEPS });
  });

  it("lets a turn the provider paused at the last step go on as it was, with nothing said after it, and not for ever", async () => {
    const paused: AgentStep = { text: "查", calls: [], stop: "pause", carry: ["searching"] };
    const model = scripted([call("a", "echo", { say: "1" }), paused, call("b", "echo", { say: "2" }), { text: "做完了", calls: [], stop: "end" }]);
    expect((await run(model, { maxSteps: 2 })).end).toEqual({ ok: true, text: "查\n\n做完了", limited: true });
    expect(model.asked[2]!.turns.at(-1)).toEqual({ role: "assistant", text: "查", calls: [], carry: ["searching"] });
    expect(model.asked[2]!.wordsOnly).toBeUndefined();
    expect(model.asked[3]!.turns.at(-1)).toEqual({ role: "user", text: OUT_OF_STEPS });

    const always = scripted(Array.from({ length: 20 }, () => paused));
    expect((await run(always, { maxSteps: 2 })).end).toMatchObject({ ok: true, limited: true });
    expect(always.asked).toHaveLength(5);
  });

  it("says each time it asks the model, and what the answer used, also when it then fails", async () => {
    const used = { inputTokens: 5, cachedTokens: 1, outputTokens: 2 };
    const seen: unknown[] = [];
    const model = scripted([{ ...call("a", "echo", { say: "1" }), usage: used }, { text: "", calls: [], stop: "refused", usage: used }]);
    await runAgentLoop({
      model, config, system: "sys", turns: [{ role: "user", text: "hi" }], tools: [echo], signal: new AbortController().signal,
      onText: () => {}, onStep: () => {}, onAsk: () => seen.push("ask"), onUsage: (u) => seen.push(u),
    });
    expect(seen).toEqual(["ask", used, "ask", used]);
  });

  it("does not ask again once it was stopped while its last tool worked", async () => {
    const stop = new AbortController();
    const slow: AgentTool = { spec: { name: "slow", description: "", schema: {} }, async run() { stop.abort(); return { content: "x" }; } };
    const model = scripted([call("a", "slow", {})]);
    let asks = 0;
    const end = await runAgentLoop({
      model, config, system: "sys", turns: [{ role: "user", text: "hi" }], tools: [slow], signal: stop.signal, onText: () => {}, onStep: () => {}, onAsk: () => { asks++; },
    });
    expect(end).toMatchObject({ ok: false, reason: "stopped" });
    expect([asks, model.asked.length]).toEqual([1, 1]);
  });

  it("says why it stopped: refused, cut off, the provider's error, or 停止", async () => {
    expect((await run(scripted([{ text: "", calls: [], stop: "refused", why: "不行" }]))).end).toMatchObject({ ok: false, reason: "refused", detail: "不行" });
    expect((await run(scripted([{ text: "寫到", calls: [], stop: "cut_off" }]))).end).toMatchObject({ ok: false, reason: "cut_off", text: "寫到" });
    expect((await run(scripted([new AgentModelError("rate_limited", "slow down")]))).end).toMatchObject({ ok: false, reason: "rate_limited", detail: "slow down" });
    const stop = new AbortController();
    const slow: AgentTool = { spec: { name: "slow", description: "", schema: {} }, async run() { stop.abort(); return { content: "x" }; } };
    const model = scripted([{ text: "", calls: [{ id: "a", name: "slow", input: {} }, { id: "b", name: "slow", input: {} }], stop: "tool" }]);
    expect((await run(model, { signal: stop.signal, tools: [slow] })).end).toMatchObject({ ok: false, reason: "stopped" });
  });
});
