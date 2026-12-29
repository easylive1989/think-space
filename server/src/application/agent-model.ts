import type { AiProvider, AssistantImage } from "@think/shared";
import type { AiConfig } from "./ai-settings";

/**
 * AI 生成's model (docs/superpowers/specs/2026-11-25-ai-agent-design.md): one step of an agent that calls tools. The
 * loop (agent-loop.ts) asks it again with each tool's result until it calls none; each provider is one AgentModel
 * (Claude: claude-agent.ts, OpenAI: openai-agent.ts), so nothing here knows which one answers.
 */

/** a PDF the owner attached, as it is */
interface AskPdf { name: string; base64: string }

/** a tool the model may call: its name, what it is for, and its input as JSON Schema */
export interface AgentToolSpec { name: string; description: string; schema: object }

/** a call the model made: id ties its result to it */
export interface AgentCall { id: string; name: string; input: unknown }

/** a tool's result as the model reads it next */
export interface AgentResult { id: string; content: string; isError?: boolean }

/**
 * The conversation an agent step reads: the owner's words (with what they attached), the model's own turns (its words,
 * the calls it made, and carry: what its provider wants back as it was, such as Claude's thinking or OpenAI's reasoning
 * items, held only in this job's memory), and the results of its calls.
 */
export type AgentTurn =
  | { role: "user"; text: string; images?: AssistantImage[]; pdfs?: AskPdf[] }
  | { role: "assistant"; text: string; calls: AgentCall[]; carry?: unknown }
  | { role: "tool"; results: AgentResult[] };

export interface AgentStepRequest {
  system: string;
  turns: AgentTurn[];
  tools: AgentToolSpec[];
  /**
   * the model may only answer in words. The tools are named all the same: a conversation that called them is not one a
   * provider takes without them, and what it cached of it starts with them
   */
  wordsOnly?: boolean;
  maxTokens: number;
  /**
   * the provider's own web search may be used (Claude's web_search server tool, OpenAI's web_search): the provider
   * searches, never our server, and the results come back in carry (Paul 2026-11-25: always on)
   */
  webSearch?: boolean;
}

/** what a step used, in tokens: all the input the model read, how much of that came from the provider's cache, and all it wrote (thinking too) */
export interface AgentUsage { inputTokens: number; cachedTokens: number; outputTokens: number }

/**
 * One step's answer. stop: end (it answered, no calls), tool (it called tools), pause (the provider paused a long turn
 * of its own tools, such as web search: asked again with carry, it goes on), cut_off (ran out of room), refused (would
 * not answer; why: the provider's own reason)
 */
export interface AgentStep {
  text: string;
  calls: AgentCall[];
  carry?: unknown;
  stop: "end" | "tool" | "pause" | "cut_off" | "refused";
  why?: string;
  /** what the provider searched the web for in this step */
  searches?: string[];
  /** absent: the provider did not say */
  usage?: AgentUsage;
}

export interface AgentModel {
  provider: AiProvider;
  /** one step; its words stream to onText as they come. Throws AgentModelError, or the signal's reason once aborted */
  step(request: AgentStepRequest, config: AiConfig, signal: AbortSignal, onText: (delta: string) => void): Promise<AgentStep>;
}

/** what went wrong, without the key in it; detail: why, in the provider's own words */
export class AgentModelError extends Error {
  constructor(public reason: "invalid_key" | "rate_limited" | "error", public detail?: string) {
    super(reason);
  }
}
