// only the traditional-to-simplified tables: the whole package is 2 MB, and the trial ships this file to the browser
import * as OpenCC from "opencc-js/t2cn";
import { colorsAsText, MENTION_RE } from "@think/shared";

export interface Normalized {
  norm: string;
  /** map[i] is where norm[i] came from in the original text (UTF-16 offsets) */
  map: number[];
}

const toSimplified = OpenCC.Converter({ from: "tw", to: "cn" });
const ASCII_PUNCT = /[!-/:-@[-`{-~]/;
/** inline markdown markers: `認知**偏誤**` must still be found by 認知偏誤 */
const INLINE_MARKERS = new Set(["*", "_", "~", "`"]);
/** heading and quote markers at the start of a line */
const LINE_MARKERS = new Set(["#", ">"]);
const MAX_TERMS = 8;

const simplified = new Map<string, string>();
/**
 * One character at a time, never by phrase: OpenCC's phrase tables convert 著 inside 著名 differently
 * from 著 alone, and a query must normalize like any substring of the text it should find.
 */
function simplifyChar(ch: string): string {
  let out = simplified.get(ch);
  if (out === undefined) {
    const c = toSimplified(ch);
    out = c.length === ch.length ? c : ch;
    simplified.set(ch, out);
  }
  return out;
}

/** full-width ASCII (typed by CJK input methods) to half-width, then lower case; always one unit per unit */
function foldChar(ch: string): string {
  const code = ch.codePointAt(0)!;
  let out = code >= 0xff01 && code <= 0xff5e ? String.fromCharCode(code - 0xfee0) : ch;
  out = simplifyChar(out);
  const lower = out.toLowerCase();
  return lower.length === out.length ? lower : out;
}

/**
 * The form both the index and queries are compared in. A pure per-character function, so any
 * substring of a text normalizes the same way as that text's slice. Dropped characters (markdown
 * escapes and markers) leave no entry; every kept character keeps its length, so the map can point
 * highlights back at the original text.
 */
export function normalizeWithMap(text: string): Normalized {
  let norm = "";
  const map: number[] = [];
  let lineStart = true;
  for (let i = 0; i < text.length;) {
    const ch = String.fromCodePoint(text.codePointAt(i)!);
    const at = i;
    i += ch.length;
    // "\*" and friends come from the markdown serializer (P4); they are not part of the content
    if (ch === "\\" && i < text.length && ASCII_PUNCT.test(text[i]!)) continue;
    if (INLINE_MARKERS.has(ch)) continue;
    if (lineStart && LINE_MARKERS.has(ch)) continue;
    lineStart = ch === "\n";
    const out = foldChar(ch);
    norm += out;
    for (let k = 0; k < out.length; k++) map.push(at + k);
  }
  return { norm, map };
}

/** what goes into the search index: mention labels are snapshots that may name hidden cards, so they go first */
export function indexText(text: string): string {
  return normalizeWithMap(colorsAsText(text).replace(MENTION_RE, "")).norm;
}

/** whitespace-separated, normalized, deduplicated, empty ones dropped, at most 8 */
export function queryTerms(q: string): string[] {
  // FTS5 ends a string at a NUL, so one in a query is a gap like a space
  const terms = q.split(/[\s\0]+/).map((t) => normalizeWithMap(t).norm).filter(Boolean);
  return [...new Set(terms)].slice(0, MAX_TERMS);
}
