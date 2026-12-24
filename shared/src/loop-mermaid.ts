import { parseMermaidPaste } from "./mermaid-paste";
import { LOOP_ADD_LINKS_MAX, LOOP_PASTE_MAX, loopOrder, type LoopDiagram, type LoopLinkData, type LoopNodeData, type LoopSign } from "./loop-diagram";
import type { LoopPaste } from "./loop-ops";

/**
 * A causal loop diagram as Mermaid (docs/superpowers/specs/2026-11-26-loop-diagram-design.md 6): a flowchart whose
 * links say + or − (GitHub and Obsidian draw it), what is copied and what an export has; and Mermaid or lines of text
 * pasted in, each link's words read as its sign and delay.
 */

type Like = { id: string; kind?: string; text: string; data: unknown };

/** words Mermaid shows as they are inside a quoted label: what it would read as markup becomes its entity code */
function label(words: string): string {
  const shown = words.trim();
  if (!shown) return " ";
  return shown.split("\n").map((line) => line
    .replace(/#/g, "#35;").replace(/"/g, "#quot;").replace(/</g, "#lt;").replace(/>/g, "#gt;").replace(/`/g, "#96;"),
  ).join("<br>");
}

/** a link's sign as written: + or − (the minus sign, as a book prints it) */
export const signWords = (l: { data: { sign: LoopSign; delay?: true } }) => `${l.data.sign === "-" ? "−" : "+"}${l.data.delay ? " 延遲" : ""}`;

/**
 * The diagram, or the variables in `from` and the links between them, as a Mermaid flowchart (left to right):
 * variables as n1, n2… in the order made, each link's sign (and 延遲) on it. `text`: a variable's words as written (an
 * export gives mentions by name).
 */
export function loopMermaid<T extends Like>(d: LoopDiagram<T>, o: { from?: Iterable<string>; text?: (n: T & { data: LoopNodeData }) => string } = {}): string {
  const only = o.from ? new Set(o.from) : null;
  const nodes = d.nodes.filter((n) => !only || only.has(n.id));
  const key = new Map(nodes.map((n, i) => [n.id, `n${i + 1}`]));
  const lines = ["flowchart LR"];
  for (const n of nodes) lines.push(`  ${key.get(n.id)}["${label(o.text ? o.text(n) : n.text)}"]`);
  for (const l of [...d.links].sort(loopOrder) as (T & { data: LoopLinkData })[]) {
    const from = key.get(l.data.from);
    const to = key.get(l.data.to);
    if (from && to) lines.push(`  ${from} -->|"${signWords(l)}"| ${to}`);
  }
  return `${lines.join("\n")}\n`;
}

const PLUS = new Set(["", "+", "＋", "s", "同"]);
const MINUS = new Set(["-", "−", "－", "–", "o", "反"]);
const DELAY_RE = /延遲|\/\/|‖/g;

/** a link's words as its sign and delay; null when they are neither + nor − */
export function readSign(words: string): { sign: LoopSign; delay: boolean } | null {
  const delay = DELAY_RE.test(words);
  DELAY_RE.lastIndex = 0;
  const rest = words.replace(DELAY_RE, "").replace(/\s+/g, "").toLowerCase();
  if (PLUS.has(rest)) return { sign: "+", delay };
  if (MINUS.has(rest)) return { sign: "-", delay };
  return null;
}

/** what a paste read as: variables and links, lines not understood, and whether it was cut */
export interface LoopPasteRead { paste: LoopPaste; skipped: number; truncated: boolean }

/**
 * Pasted text as variables and links: a Mermaid flowchart as written, its links' words read as signs (none is +; one
 * that is neither + nor − is a line not understood); any other text as one variable a line, not linked. At most
 * LOOP_PASTE_MAX variables and LOOP_ADD_LINKS_MAX links (more is `truncated`). Null when there is nothing in it.
 */
export function parseLoopPaste(text: string): LoopPasteRead | null {
  const read = parseMermaidPaste(text, LOOP_PASTE_MAX);
  if (!read) return null;
  const { mermaid } = read;
  const nodes = read.paste.nodes;
  let skipped = read.skipped;
  const links: LoopPaste["links"] = [];
  if (mermaid) {
    for (const l of read.paste.links) {
      const s = readSign(l.text);
      if (!s) skipped++;
      else links.push({ from: l.from, to: l.to, ...s });
    }
  }
  const truncated = read.truncated || nodes.length > LOOP_PASTE_MAX || links.length > LOOP_ADD_LINKS_MAX;
  return { paste: { nodes: nodes.slice(0, LOOP_PASTE_MAX), links: links.slice(0, LOOP_ADD_LINKS_MAX) }, skipped, truncated };
}
