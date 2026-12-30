/**
 * What the fake Claude and OpenAI answer AI 生成 with (docs/superpowers/specs/2026-11-25-ai-agent-design.md): a script in
 * the owner's newest message says which tools to call, one per step, so a test says exactly what the agent does. Each
 * fake turns this into its own wire format (Claude's tool_use, OpenAI's function_call) and reads the results back.
 *
 *  - `工具：[{"name":"edit_article","input":{…}}, …]` on one line: the k-th step calls the k-th tool (after k results).
 *    A string "$2.fileId" in an input is the field fileId of the 2nd result (JSON); "{{$2.fileId}}" inside a string
 *    is put in its place. When every tool has been called, it answers 完成： and the last result.
 *  - 只回答: no tools, a few words. 太忙: HTTP 429. 慢慢來: the first step waits 30 seconds (to press 停止). 等一下: the
 *    second step waits 6 seconds (to change things meanwhile; `waitMs` makes it
 *    shorter, for unit tests that change things right away). 壞工具: calls a tool that is not there once, then says
 *    so. 一直錯: calls one that is not there every time. 一直做: calls the script's first tool every time.
 *  - With no tools offered (the steps ran out) it says how far it got.
 *  - 搜尋網路: the first step searches the web with the provider's own tool (a fake result, nothing fetched).
 *  - `回答：…` on a line of its own: when the script is done, the answer is that line ({{$n.path}} filled in), so an
 *    answer can cite with mentions (問 AI).
 *  - 和 AI 一起回顧 (its tools offered, no script): the first message (開始回顧) reads the day, plans 3 questions and asks
 *    about the todos of <asked>, else the day's first highlight; 「好了」 saves FAKE_REVIEW_NOTE (with 「想做的事」 in it, it offers
 *    FAKE_REVIEW_TODOS too); anything else is answered with the next question.
 */

export const isAgentAsk = (system: string) => system.startsWith("You are Think Space AI");

export interface AgentSeen {
  /** the owner's newest words */
  said: string;
  /** the results of this message's calls so far, oldest first */
  results: { content: string; isError: boolean }[];
  /** the tools offered this step */
  tools: string[];
  /** the provider's web search was offered */
  webSearch: boolean;
  /** it searched already in this message */
  searched: boolean;
}

export interface AgentAnswer { text: string; calls: { name: string; input: unknown }[]; delayMs?: number; busy?: boolean; search?: string }

export const FAKE_AGENT_DONE = "完成：";
export const FAKE_AGENT_ONLY_WORDS = "好的，我只是回答，沒有動任何東西。";
export const FAKE_AGENT_OUT_OF_STEPS = "做到一半停下來了：還有幾步沒做。";
const FAKE_AGENT_TOOL_FAILED = "工具失敗了：";
/** 搜尋網路: what the fake searches the web for, and the one page it finds (never fetched from anywhere) */
export const FAKE_SEARCH_QUERY = "Think Space 假的搜尋";
export const FAKE_SEARCH_TITLE = "假的搜尋結果";
export const FAKE_SEARCH_URL = "https://search.example/fake";
/** 和 AI 一起回顧: the next question, and the note it saves */
export const FAKE_REVIEW_NEXT = "下一題：這件事你想怎麼試試看？";
/** what 「好了」 with 「想做的事」 offers for the list, about the day's first article */
export const FAKE_REVIEW_TODOS = ["把慢慢讀的三個重點畫成一張圖", "關掉手機的通知一個星期", "找朋友聊這篇文章"];
export const FAKE_REVIEW_NOTE = { title: "回顧筆記", markdown: "- 想慢慢讀，少切去看訊息。" };

/** 搜尋網路 in the owner's words: the first step searches the web (with the provider's tool) before the rest */
export function fakeAgentAnswer(seen: AgentSeen, waitMs = 6_000): AgentAnswer {
  const answer = scriptedAnswer(seen, waitMs);
  if (answer.busy || !seen.said.includes("搜尋網路") || !seen.webSearch || seen.searched) return answer;
  return { ...answer, search: FAKE_SEARCH_QUERY, text: `搜尋到：${FAKE_SEARCH_TITLE}。${answer.text}` };
}

/** what the AI says on a todo (和 AI 一起做) */
export const FAKE_TODO_STEP = "第一步：先挑兩篇，各寫一句它在說什麼。\n\n挑好了告訴我，我們再比較。";

function scriptedAnswer(seen: AgentSeen, waitMs: number): AgentAnswer {
  const { said, results } = seen;
  if (said.includes("太忙")) return { text: "", calls: [], busy: true };
  if (!seen.tools.length) return { text: FAKE_AGENT_OUT_OF_STEPS, calls: [] };
  if (said.includes("只回答")) return { text: FAKE_AGENT_ONLY_WORDS, calls: [] };
  if (said.includes("一直錯")) return { text: "", calls: [{ name: "no_such_tool", input: {} }] };
  if (said.includes("壞工具") && !results.length) return { text: "", calls: [{ name: "no_such_tool", input: {} }] };
  if (said.includes("壞工具")) return { text: `${FAKE_AGENT_TOOL_FAILED}${results.at(-1)!.content}`, calls: [] };
  const script = scriptOf(said);
  const k = results.length;
  if (seen.tools.includes("save_review_note") && !script.length) return reviewAnswer(said, results);
  const delayMs = said.includes("慢慢來") && k === 0 ? 30_000 : said.includes("等一下") && k === 1 ? waitMs : undefined;
  if (said.includes("一直做") && script.length) return { text: "", calls: [{ name: script[0]!.name, input: resolve(script[0]!.input, results) }], delayMs };
  if (k < script.length) return { text: "", calls: [{ name: script[k]!.name, input: resolve(script[k]!.input, results) }], delayMs };
  const answer = /(?:^|\n)回答：(.*)/.exec(said)?.[1];
  if (answer !== undefined) return { text: String(resolve(answer.replace(/\\n/g, "\n"), results)), calls: [], delayMs };
  // 和 AI 一起做: its first message, with no steps scripted
  if (said.includes("<todo>") && !script.length) return { text: FAKE_TODO_STEP, calls: [], delayMs };
  return { text: `${FAKE_AGENT_DONE}${results.at(-1)?.content ?? ""}`, calls: [], delayMs };
}

/** 和 AI 一起回顧, a step at a time */
function reviewAnswer(said: string, results: AgentSeen["results"]): AgentAnswer {
  const k = results.length;
  if (said.includes("開始回顧") || said.includes("Let's review")) {
    if (k === 0) return { text: "", calls: [{ name: "day_activity", input: {} }] };
    if (k === 1) return { text: "", calls: [{ name: "plan_review", input: { questions: 3 } }] };
    // the todos of the start are asked about first
    const asked = JSON.parse(/<asked>(.*?)<\/asked>/.exec(said)?.[1] ?? "[]") as { text: string; days: number }[];
    if (asked.length) return { text: `先問上次想做的事。${asked.map((a) => (a.days > 30 ? `「${a.text}」放了一陣子，還想做嗎？` : `「${a.text}」做了嗎？`)).join("")}`, calls: [] };
    const day = fieldOf(results, 1, "") as { articles?: { id: string; title: string }[]; highlights?: { quote: string }[] } | undefined;
    return { text: `那天你讀了《[[${day?.articles?.[0]?.id ?? ""}|${day?.articles?.[0]?.title ?? ""}]]》。你畫了「${day?.highlights?.[0]?.quote ?? ""}」，畫它的時候想到什麼？`, calls: [] };
  }
  if (said.includes("好了")) {
    if (k === 0) return { text: "", calls: [{ name: "save_review_note", input: FAKE_REVIEW_NOTE }] };
    if (said.includes("想做的事") && k === 1) return { text: "", calls: [{ name: "day_activity", input: {} }] };
    if (said.includes("想做的事") && k === 2) {
      const source = fieldOf(results, 2, "articles[0].id") as string;
      return { text: "", calls: [{ name: "propose_todos", input: { todos: FAKE_REVIEW_TODOS.map((text, i) => ({ text, ...(i === 1 ? {} : { source }) })) } }] };
    }
    return { text: "整理好了，放在文件的「回顧」。", calls: [] };
  }
  return { text: FAKE_REVIEW_NEXT, calls: [] };
}

function scriptOf(said: string): { name: string; input: unknown }[] {
  const at = said.indexOf("工具：");
  if (at < 0) return [];
  const line = said.slice(at + 3).split("\n")[0]!.trim();
  try {
    const parsed = JSON.parse(line) as unknown;
    return Array.isArray(parsed) ? parsed as { name: string; input: unknown }[] : [];
  } catch {
    return [];
  }
}

function fieldOf(results: AgentSeen["results"], n: number, path: string): unknown {
  let value: unknown;
  try {
    value = JSON.parse(results[n - 1]?.content ?? "null");
  } catch {
    return undefined;
  }
  for (const part of path.split(/\.|\[(\d+)\]/).filter(Boolean)) value = (value as Record<string, unknown> | undefined)?.[part];
  return value;
}

function resolve(input: unknown, results: AgentSeen["results"]): unknown {
  if (typeof input === "string") {
    const whole = /^\$(\d+)\.(.+)$/.exec(input);
    if (whole) return fieldOf(results, Number(whole[1]), whole[2]!);
    return input.replace(/\{\{\$(\d+)\.([^}]+)\}\}/g, (_, n: string, path: string) => String(fieldOf(results, Number(n), path)));
  }
  if (Array.isArray(input)) return input.map((v) => resolve(v, results));
  if (input && typeof input === "object") return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, resolve(v, results)]));
  return input;
}

/** what the owner said and what came back, from Claude's messages */
export function claudeSeen(body: any): AgentSeen {
  const messages: any[] = body.messages ?? [];
  const textOf = (m: any) => (typeof m.content === "string" ? m.content : m.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join(""));
  let at = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    const words = m.role === "user" && (typeof m.content === "string" || m.content.some((b: any) => b.type === "text"));
    // the steps ran out: that notice is not the owner's
    if (words && !textOf(m).startsWith("（已經用完")) { at = i; break; }
  }
  const results = messages.slice(at + 1).filter((m) => m.role === "user" && Array.isArray(m.content))
    .flatMap((m) => m.content.filter((b: any) => b.type === "tool_result"))
    .map((b: any) => ({ content: typeof b.content === "string" ? b.content : JSON.stringify(b.content), isError: !!b.is_error }));
  const searched = messages.slice(at + 1).some((m) => m.role === "assistant" && Array.isArray(m.content) && m.content.some((b: any) => b.type === "server_tool_use"));
  const tools: any[] = body.tool_choice?.type === "none" ? [] : body.tools ?? [];
  return {
    said: at >= 0 ? textOf(messages[at]) : "", results, searched,
    tools: tools.filter((t) => !t.type?.startsWith("web_search")).map((t) => t.name), webSearch: tools.some((t) => t.type?.startsWith("web_search")),
  };
}

/** the same from OpenAI's input items */
export function openAiSeen(body: any): AgentSeen {
  const items: any[] = body.input ?? [];
  const textOf = (m: any) => (typeof m.content === "string" ? m.content : m.content.filter((c: any) => c.type === "input_text").map((c: any) => c.text).join(""));
  let at = -1;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].role === "user" && !textOf(items[i]).startsWith("（已經用完")) { at = i; break; }
  }
  const results = items.slice(at + 1).filter((o) => o.type === "function_call_output")
    .map((o) => ({ content: String(o.output).replace(/^錯誤：/, ""), isError: String(o.output).startsWith("錯誤：") }));
  const tools: any[] = body.tool_choice === "none" ? [] : body.tools ?? [];
  return {
    said: at >= 0 ? textOf(items[at]) : "", results, searched: items.slice(at + 1).some((o) => o.type === "web_search_call"),
    tools: tools.filter((t) => t.type === "function").map((t) => t.name), webSearch: tools.some((t) => t.type === "web_search"),
  };
}
