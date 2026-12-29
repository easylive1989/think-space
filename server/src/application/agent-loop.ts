import type { AiConfig } from "./ai-settings";
import { AgentModelError, type AgentCall, type AgentModel, type AgentResult, type AgentToolSpec, type AgentTurn, type AgentUsage } from "./agent-model";

/**
 * AI 生成's loop (docs/superpowers/specs/2026-11-25-ai-agent-design.md): ask the model, run the tools it calls, give it
 * their results, and again, until it calls none. Limits: MAX_STEPS steps (then it is asked, with no tool to call, to say in a
 * sentence how far it got: the owner can say 繼續), and a tool that fails BAD_CALLS_IN_A_ROW times running ends it.
 */

/** steps at most, as other agents count them (OpenAI Agents SDK 10, AI SDK 20, LangGraph 25) */
const MAX_STEPS = 25;
/** the same tool failing this many times running ends the message: the model is not finding its way */
export const BAD_CALLS_IN_A_ROW = 3;
/** room for one step's words and calls (a whole rewritten section, an SVG) */
const STEP_MAX_TOKENS = 16_000;
/** what the model is told when the steps run out: say where it got to, and stop */
export const OUT_OF_STEPS = "（已經用完這則訊息可以做的步數。請用一兩句話告訴使用者做到哪裡、還剩什麼沒做，然後停下來；使用者可以說「繼續」。）";
/** a turn paused again and again at the end of the steps is asked to go on at most this many times more */
const PAUSES_MAX = 3;

/** what a tool did, as the activity under the message shows it */
export interface ToolOutcome {
  /** what the model reads next (JSON or words) */
  content: string;
  /** the model's call was wrong (bad input, nothing found…): it reads why and may try again */
  isError?: boolean;
  /** a short line for the owner: 改了文章 2 處、讀了白板 */
  summary?: string;
}

/** a tool of the agent: what the model sees, and what it does (throws only for a fault of ours, never the model's) */
export interface AgentTool {
  spec: AgentToolSpec;
  run(input: unknown, signal: AbortSignal): Promise<ToolOutcome>;
}

export interface LoopStep { tool: string; summary: string; ok: boolean }

export type LoopEnd =
  | { ok: true; text: string; limited: boolean }
  | { ok: false; reason: "invalid_key" | "rate_limited" | "refused" | "cut_off" | "bad_answer" | "error" | "stopped"; text: string; detail?: string };

export async function runAgentLoop(opts: {
  model: AgentModel;
  config: AiConfig;
  system: string;
  /** the conversation so far, ending with the owner's message */
  turns: AgentTurn[];
  tools: AgentTool[];
  signal: AbortSignal;
  /** the model's words as they come, across every step */
  onText: (delta: string) => void;
  /** each tool call as it ends */
  onStep: (step: LoopStep) => void;
  /** the model is asked (each step once) */
  onAsk?: () => void;
  /** what an answer used, as the provider said, whatever comes of the answer (none for a step that failed or was stopped halfway) */
  onUsage?: (usage: AgentUsage) => void;
  maxSteps?: number;
  /** the provider's web search may be used (not on the last step, which only says how far it got) */
  webSearch?: boolean;
}): Promise<LoopEnd> {
  const { model, config, signal } = opts;
  const byName = new Map(opts.tools.map((t) => [t.spec.name, t]));
  const specs = opts.tools.map((t) => t.spec);
  const turns = [...opts.turns];
  const maxSteps = opts.maxSteps ?? MAX_STEPS;
  let said = "";
  const onText = (delta: string) => { said += delta; opts.onText(delta); };
  /** the tool failing now and how many times running */
  let failing = { name: "", times: 0 };
  /** the last answer was a paused turn, still to go on */
  let paused = false;
  try {
    for (let step = 0; ; step++) {
      // a turn the provider paused goes on as it was, with nothing said after it, before the last step
      const last: boolean = step >= maxSteps && !paused;
      if (paused && step >= maxSteps + PAUSES_MAX) return { ok: true, text: said, limited: true };
      if (last) turns.push({ role: "user", text: OUT_OF_STEPS });
      // a step after another's words: they read as one answer
      if (said && !/\s$/.test(said)) onText("\n\n");
      // the time ran out while a tool worked (or before the first step): the model is not asked again
      if (signal.aborted) throw signal.reason;
      opts.onAsk?.();
      const answer = await model.step({
        system: opts.system, turns, tools: specs, maxTokens: STEP_MAX_TOKENS, ...(opts.webSearch ? { webSearch: true } : {}), ...(last ? { wordsOnly: true } : {}),
      }, config, signal, onText);
      if (answer.usage) opts.onUsage?.(answer.usage);
      for (const query of answer.searches ?? []) opts.onStep({ tool: "web_search", summary: `搜尋了網路：${query}`, ok: true });
      if (answer.stop === "refused") return { ok: false, reason: "refused", text: said, detail: answer.why };
      // the provider paused its own tools' turn: asked again with what it has so far, it goes on (a step of its own)
      paused = answer.stop === "pause" && !last;
      if (paused) {
        turns.push({ role: "assistant", text: answer.text, calls: [], carry: answer.carry });
        continue;
      }
      if (answer.stop === "cut_off" && !answer.calls.length) return { ok: false, reason: "cut_off", text: said };
      if (!answer.calls.length || last) return { ok: true, text: said, limited: last };
      turns.push({ role: "assistant", text: answer.text, calls: answer.calls, carry: answer.carry });
      const results: AgentResult[] = [];
      for (const call of answer.calls) {
        if (signal.aborted) throw signal.reason;
        const outcome = await runCall(byName, call, signal);
        results.push({ id: call.id, content: outcome.content, ...(outcome.isError ? { isError: true } : {}) });
        opts.onStep({ tool: call.name, summary: outcome.summary ?? call.name, ok: !outcome.isError });
        failing = outcome.isError ? { name: call.name, times: failing.name === call.name ? failing.times + 1 : 1 } : { name: "", times: 0 };
        if (failing.times >= BAD_CALLS_IN_A_ROW) return { ok: false, reason: "bad_answer", text: said };
      }
      turns.push({ role: "tool", results });
    }
  } catch (err) {
    if (signal.aborted) return { ok: false, reason: "stopped", text: said };
    if (err instanceof AgentModelError) return { ok: false, reason: err.reason, text: said, detail: err.detail };
    return { ok: false, reason: "error", text: said, detail: err instanceof Error ? err.message : undefined };
  }
}

async function runCall(tools: Map<string, AgentTool>, call: AgentCall, signal: AbortSignal): Promise<ToolOutcome> {
  const tool = tools.get(call.name);
  if (!tool) return { content: `沒有「${call.name}」這個工具。`, isError: true, summary: `呼叫了不存在的工具 ${call.name}` };
  return tool.run(call.input, signal);
}
