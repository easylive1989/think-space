import type { AiChoiceInput, AiChoiceView } from "./ai-providers";

/**
 * AI 簡介 (2026-12-03, docs/superpowers/specs/2026-12-03-inbox-ai-brief-design.md): a short brief of an article still in
 * the inbox, written by AI when the owner asks, to decide whether to read it. Kept as the article's summary (摘要), so it
 * stays with the article once kept in 文件; the article itself is not changed.
 */

/** the owner's prompt is at most this long */
export const BRIEF_PROMPT_MAX = 4000;
/** a brief is at most this long: an article's summary is (SUMMARY_MAX) */
export const BRIEF_MAX = 1000;

/** what the brief is asked for until the owner writes their own (設定 › AI) */
export const DEFAULT_BRIEF_PROMPT = `用繁體中文寫這篇的簡介，給還沒決定要不要讀的我看：
- 第一句說這篇在講什麼
- 接著 2–3 個重點或結論，用「- 」列出
- 最後一句說適合誰讀、大概要花多久
只根據文章內容，不要補充文章沒有的事。`;

/** who wrote an article's summary, when AI did: the model, when, and whether it had only a podcast's notes to go on */
export interface ArticleBrief {
  model: string;
  at: number;
  /** a podcast episode without its transcript yet: written from its show notes alone */
  notesOnly?: true;
}

/** refused: the model would not; empty: it answered nothing */
export type BriefFailure = "invalid_key" | "rate_limited" | "refused" | "empty" | "error";

/** a brief being written lives on the server only while it waits or runs; a finished one is the article's summary */
export type BriefProgress =
  | { state: "idle" }
  /** waiting for one of the briefs written at once to end */
  | { state: "queued"; sections?: true }
  /** text: what is written so far; sections: only the gists of its parts are being written (逐段大意 again) */
  | { state: "running"; text: string; sections?: true }
  /**
   * message: in Chinese, for the CLI; the site says it from the reason. sections: the brief was kept, only the
   * gists of its parts (逐段大意) were not written
   */
  | { state: "failed"; reason: BriefFailure; message: string; sections?: true };

/** AI 簡介's model and prompt, as 設定 › AI shows them */
export interface BriefSettingsView extends AiChoiceView {
  prompt: string; defaultPrompt: string;
  /** whether a long article's parts have their gists written with its brief (逐段大意) */
  sections: boolean;
}
/** sections: absent, as it was */
export interface BriefSettingsInput extends AiChoiceInput { prompt: string; sections?: boolean }

/**
 * a brief as read: its lines, a run of "- " lines a list (a brief is plain text; nothing else of markdown is read)
 */
export type BriefBlock = { kind: "line"; text: string } | { kind: "list"; items: string[] };
export function briefBlocks(text: string): BriefBlock[] {
  const out: BriefBlock[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const item = /^[-•・*]\s+(.*)$/.exec(line);
    if (item) {
      const last = out[out.length - 1];
      if (last?.kind === "list") last.items.push(item[1]!);
      else out.push({ kind: "list", items: [item[1]!] });
    } else if (line) out.push({ kind: "line", text: line });
  }
  return out;
}
