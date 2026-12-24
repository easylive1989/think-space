import { MENTION_RE } from "@think/shared";

/** something the owner picked with @ (or [[) to ask about: read first, whatever the scope */
export interface Named { id: string; label: string }

/** things one question names at most (the server reads no more) */
export const NAMED_MAX = 20;

/** "@query" or "[[query" just before the caret: the menu's query and where it starts; null when none */
export function namedQuery(text: string, caret: number): { query: string; from: number } | null {
  const before = text.slice(0, caret);
  const brackets = /\[\[([^\]\n|]{0,40})$/.exec(before);
  if (brackets) return { query: brackets[1]!, from: brackets.index };
  // an @ starts a word (not an email), and its query has no spaces
  const at = /(^|[\s(（「『"'])@([^\s@]{0,40})$/.exec(before);
  if (at) return { query: at[2]!, from: at.index + at[1]!.length };
  return null;
}

const plainLabel = (label: string) => label.replace(/[[\]|\\\n]/g, " ").replace(/\s+/g, " ").trim();

/** the question as sent: the owner's words, then a line of mentions of what was picked */
export function withNamed(said: string, named: readonly Named[]): string {
  if (!named.length) return said;
  return `${said}\n\n${named.map((n) => `[[${n.id}|${plainLabel(n.label)}]]`).join(" ")}`;
}

/** a question as sent, back into the owner's words and what it named (its last line, when it is only mentions) */
export function splitNamed(text: string): { said: string; named: Named[] } {
  const cut = text.lastIndexOf("\n\n");
  const last = cut < 0 ? "" : text.slice(cut + 2);
  if (!last.trim() || last.replace(MENTION_RE, "").trim() !== "") return { said: text, named: [] };
  const named = [...last.matchAll(MENTION_RE)].map((m) => ({ id: m[1]!, label: m[2]! }));
  return { said: text.slice(0, cut), named };
}
