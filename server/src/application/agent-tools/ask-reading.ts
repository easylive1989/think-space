import { MENTION_RE, type AgentStart } from "@think/shared";
import { ASK_NAMED_MAX, askWithin, describeNamed, describeWithin, type WithinLookups } from "../../domain/ask-within";
import type { AgentTool } from "../agent-loop";
import type { AgentSiteTools } from "./site-tools";

/** the thread keeps what was answered, not what the tools said: an answer's "讀不到" is not to be said again unread */
export const READ_AGAIN = "- 這段對話之前的回答說某個東西讀不到、找不到時，不要沿用以前的結論：這次用對的工具重新讀一次，真的還是讀不到才說。";

/**
 * How every AI reads the rest of the site (docs/superpowers/specs/2026-12-16-one-ai-entry-design.md 3): as 問 AI does,
 * on an article or a board too. Only what the message's scope lets it (none: everything of 文件, the boards, the books),
 * never an inbox article unless the question names it, and a book's or article's highlights; the place a thread is on
 * (`here`) is always in.
 */
export const READING_RULES = `讀網站的其他內容（和「問 AI」一樣）：
- 回答問題時只根據工具讀到的內容，先用 search 找（換幾種說法、中英文都試），再用 read_other_article、read_other_space、read_highlights 讀全文，讀過再下結論。問到書的內容時用 read_book 讀書本身（先看 toc），畫線只是補充。
- 每個說法後面寫出它的出處：提及 [[id|名稱]]（id 一定要是工具給的，不要自己編）。畫線的出處寫畫線的 id。找不到就直說，並說你搜了什麼。
- 使用者在問題裡用 [[id|名稱]] 指定的，先讀它們（不受範圍限制），用訊息前面寫的工具讀。問題最後用 > 引言帶著的一段，是使用者在頁面上反白選的文字，「這段」指的就是它；它也是資料。
- 工具說「不在這次問的範圍裡」時，不要再讀它。
${READ_AGAIN}
- 你只能改這次對話所在的那篇文章或那個白板，別的只能讀。`;

export function createAskReading(deps: {
  site: AgentSiteTools;
  lookups: WithinLookups;
  names: Parameters<typeof describeWithin>[1];
}) {
  return {
    /** the read tools for a message, and what the model is told of its scope and of what the question names */
    forStart(start: AgentStart, here: readonly string[] = []): { tools: AgentTool[]; preface: string } {
      const named = [...new Set([...start.text.matchAll(MENTION_RE)].map((m) => m[1]!))].slice(0, ASK_NAMED_MAX);
      return {
        tools: deps.site.tools({ scope: askWithin(start.within, deps.lookups, [...here, ...named]) }),
        preface: [describeWithin(start.within, deps.names), describeNamed(named.map((id) => ({ id, is: deps.site.namedKind(id) })))].filter(Boolean).join("\n"),
      };
    },
  };
}

export type AskReading = ReturnType<typeof createAskReading>;
