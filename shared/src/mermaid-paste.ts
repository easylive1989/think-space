/**
 * Pasted text read as nodes and links (a causal loop diagram's paste, shared/src/loop-mermaid.ts): a Mermaid
 * flowchart as written (GitHub and Obsidian draw it), or lines of text. A node's shape draws nothing here: only its
 * words are kept.
 */

/** what a paste read as: nodes (by their key in the paste) and the links between them, each with its words */
export interface MermaidPaste {
  nodes: { key: string; text: string }[];
  links: { from: string; to: string; text: string }[];
}
/** `mermaid`: it was a Mermaid flowchart (not lines of text); `skipped`: Mermaid lines not understood */
export interface MermaidPasteRead { paste: MermaidPaste; mermaid: boolean; skipped: number; truncated: boolean }

const HEADER_RE = /^(?:flowchart|graph)(?:\s+(TB|TD|BT|RL|LR))?\s*;?\s*$/i;
/** lines Mermaid has that draw nothing new here: passed over, not counted as not understood */
const PASSED_RE = /^(?:%%|subgraph\b|end\s*;?$|classDef\b|class\b|style\b|linkStyle\b|click\b|direction\b|accTitle\b|accDescr\b)/i;
const ID_RE = /^[\p{L}\p{N}_]+(?:[-.][\p{L}\p{N}_]+)*/u;
const BULLET_RE = /^(?:[-*+]|\d{1,9}[.)])(?:\s+|$)/;
const CHECK_RE = /^\[[ xX]\](?:\s+|$)/;

/** shapes as they open, longest first, and how each closes */
const OPENERS: [string, string][] = [
  ["(((", ")))"], ["([", "])"], ["((", "))"],
  ["[[", "]]"], ["[(", ")]"], ["[/", "/]"], ["[/", "\\]"], ["[\\", "\\]"], ["[\\", "/]"],
  ["{{", "}}"], ["{", "}"], ["[", "]"], ["(", ")"], [">", "]"],
];

const ENTITY: Record<string, string> = { quot: "\"", amp: "&", lt: "<", gt: ">", nbsp: " ", apos: "'" };

/** a label's words: quotes and backticks off, <br> a line, entity codes back to what they stand for */
function words(raw: string): string {
  let t = raw.trim();
  if (t.length >= 2 && t.startsWith("\"") && t.endsWith("\"")) t = t.slice(1, -1);
  if (t.length >= 2 && t.startsWith("`") && t.endsWith("`")) t = t.slice(1, -1);
  return t
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/[#&](\d{1,6});/g, (_, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/[#&]([a-z]{2,8});/gi, (m, name: string) => ENTITY[name.toLowerCase()] ?? m)
    .split("\n").map((l) => l.trim()).join("\n").trim();
}

/** a Mermaid statement's pieces at `s[i]`: each returns the place after it, or -1 */
class Reader {
  i = 0;
  constructor(readonly s: string) {}
  space() { while (this.i < this.s.length && /\s/.test(this.s[this.i]!)) this.i++; }
  done() { this.space(); return this.i >= this.s.length; }
  /** a node: its id, and its words when it has them */
  node(): { id: string; text?: string } | null {
    this.space();
    const m = ID_RE.exec(this.s.slice(this.i));
    if (!m) return null;
    this.i += m[0].length;
    const rest = this.s.slice(this.i);
    for (const [open, close] of OPENERS) {
      if (!rest.startsWith(open)) continue;
      // the words end at the first close after them (a quoted label may hold anything but a quote)
      let j = open.length;
      if (rest[j] === "\"") {
        const q = rest.indexOf("\"", j + 1);
        if (q < 0) return null;
        j = q + 1;
      }
      const end = rest.indexOf(close, j);
      if (end < 0) return null;
      this.i += end + close.length;
      this.classes();
      return { id: m[0], text: words(rest.slice(open.length, end)) };
    }
    this.classes();
    return { id: m[0] };
  }
  /** `:::name` after a node: a class, which draws nothing here */
  classes() {
    const c = /^:::[\w-]+/.exec(this.s.slice(this.i));
    if (c) this.i += c[0].length;
  }
  /** a link: whether it is drawn (an invisible one is not), and its label */
  link(): { drawn: boolean; text: string } | null {
    this.space();
    const rest = this.s.slice(this.i);
    // -- words -->, == words ==>, -. words .->
    const worded = /^<?(--|==|-\.)(?![->.=])\s*([^|]*?)\s*(-{2,}[>ox]|={2,}[>ox]?|\.-+[>ox]?|-{3,}|={3,})/.exec(rest);
    if (worded && worded[2]) {
      this.i += worded[0].length;
      return { drawn: true, text: words(worded[2]) };
    }
    const arrow = /^<?(?:-{2,}[>ox]?|-{3,}|={2,}[>ox]?|-\.+-[>ox]?|~{3,})/.exec(rest);
    if (!arrow) return null;
    this.i += arrow[0].length;
    let text = "";
    const piped = /^\s*\|([^|]*)\|/.exec(this.s.slice(this.i));
    if (piped) {
      this.i += piped[0].length;
      text = words(piped[1]!);
    }
    return { drawn: !arrow[0].includes("~"), text };
  }
  /** nodes joined by & */
  group(): { id: string; text?: string }[] | null {
    const out = [];
    for (;;) {
      const n = this.node();
      if (!n) return null;
      out.push(n);
      this.space();
      if (this.s[this.i] !== "&") return out;
      this.i++;
    }
  }
}

/** a line split at `;` that is not inside quotes or a shape */
function statements(line: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === "\"") quoted = !quoted;
    else if (!quoted && "[({".includes(c)) depth++;
    else if (!quoted && "])}".includes(c)) depth = Math.max(0, depth - 1);
    else if (!quoted && depth === 0 && c === ";") {
      out.push(line.slice(start, i));
      start = i + 1;
    }
  }
  out.push(line.slice(start));
  return out.map((s) => s.trim()).filter(Boolean);
}

/**
 * Pasted text as nodes and links: a Mermaid flowchart (`flowchart`／`graph`, maybe in a ```mermaid fence) as written,
 * any other text as one node a line (list markers off), in a chain. A Mermaid line not understood is passed over and
 * counted; at most `max` nodes. Null when there is nothing in it.
 */
export function parseMermaidPaste(text: string, max: number): MermaidPasteRead | null {
  let lines = text.replace(/\r\n?/g, "\n").split("\n");
  // a fence around it, and Mermaid's front matter and directives, are not lines of the chart
  lines = lines.filter((l) => !/^\s*```/.test(l));
  let at = lines.findIndex((l) => l.trim() && !/^\s*%%/.test(l));
  if (at >= 0 && lines[at]!.trim() === "---") {
    const close = lines.findIndex((l, i) => i > at && l.trim() === "---");
    if (close > at) at = lines.findIndex((l, i) => i > close && l.trim() && !/^\s*%%/.test(l));
  }
  const header = at >= 0 ? HEADER_RE.exec(lines[at]!.trim()) : null;
  return header ? readMermaid(lines.slice(at + 1), max) : readLines(lines, max);
}

function readLines(lines: readonly string[], max: number): MermaidPasteRead | null {
  const steps = lines.map((l) => {
    let t = l.trim();
    if (BULLET_RE.test(t)) t = t.replace(BULLET_RE, "");
    if (CHECK_RE.test(t)) t = t.replace(CHECK_RE, "");
    return t.trim();
  }).filter(Boolean);
  if (steps.length === 0) return null;
  const truncated = steps.length > max;
  const nodes = steps.slice(0, max).map((t, i) => ({ key: `s${i}`, text: t }));
  const links = nodes.slice(1).map((n, i) => ({ from: nodes[i]!.key, to: n.key, text: "" }));
  return { paste: { nodes, links }, mermaid: false, skipped: 0, truncated };
}

function readMermaid(lines: readonly string[], max: number): MermaidPasteRead | null {
  const nodes = new Map<string, { key: string; text: string }>();
  const links: MermaidPaste["links"] = [];
  const joined = new Set<string>();
  let skipped = 0;
  const meet = (n: { id: string; text?: string }) => {
    const was = nodes.get(n.id);
    if (!was) nodes.set(n.id, { key: n.id, text: n.text ?? n.id });
    else if (n.text !== undefined) was.text = n.text;
  };
  for (const line of lines) {
    const t = line.trim();
    if (!t || PASSED_RE.test(t)) continue;
    for (const st of statements(t)) {
      if (PASSED_RE.test(st)) continue;
      const r = new Reader(st);
      let from = r.group();
      if (!from) { skipped++; continue; }
      const found: { from: string[]; to: string[]; drawn: boolean; text: string }[] = [];
      const met = [...from];
      let ok = true;
      while (!r.done()) {
        const link = r.link();
        const to = link && r.group();
        if (!link || !to) { ok = false; break; }
        found.push({ from: from.map((n) => n.id), to: to.map((n) => n.id), drawn: link.drawn, text: link.text });
        met.push(...to);
        from = to;
      }
      if (!ok) { skipped++; continue; }
      for (const n of met) meet(n);
      for (const f of found) {
        if (!f.drawn) continue;
        // one link from a node to another (as 連到… makes): written again, the first one stands
        for (const a of f.from) for (const b of f.to) {
          if (a === b || joined.has(`${a}\n${b}`)) continue;
          joined.add(`${a}\n${b}`);
          links.push({ from: a, to: b, text: f.text });
        }
      }
    }
  }
  if (nodes.size === 0) return null;
  const all = [...nodes.values()];
  const truncated = all.length > max;
  const kept = all.slice(0, max);
  const keys = new Set(kept.map((n) => n.key));
  return {
    paste: { nodes: kept, links: links.filter((l) => keys.has(l.from) && keys.has(l.to)) },
    mermaid: true,
    skipped,
    truncated,
  };
}

