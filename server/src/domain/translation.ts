import { BACKGROUND_COLORS, INLINE_MATH_SOURCE, MENTION_RE, TEXT_COLORS } from "@think/shared";

/**
 * Translating an article: what is sent to the model has everything that must stay as it was (code, formulas, mentions, images,
 * addresses, escapes, colour marks, transcript times, HTML tags) swapped for placeholders ⟦n⟧, so it cannot be
 * changed; a long article goes in parts of whole paragraphs. Linear-time string work.
 */

export interface Protected { text: string; slots: string[] }

const FENCE = /^[ \t]*(`{3,}|~{3,})/; // indented too: a fence in a list item
const COLORS = TEXT_COLORS.join("|");
// a quote's color marker, in any case (`> [!NOTE]`, shared/src/quote-color.ts)
const anyCase = (word: string) => [...word].map((c) => `[${c}${c.toLowerCase()}]`).join("");
const QUOTE_MARKS = ["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"].map(anyCase).join("|");
const INLINE = new RegExp([
  "[⟦⟧]",                                      // a placeholder mark already in the text
  "(`+)[^\\n]*?\\1(?!`)",                       // inline code (backticks inside a longer run of them, too)
  "^ {0,3}\\$\\$[\\s\\S]*?\\$\\$[ \\t]*$",          // a block formula, whole (shared/src/math.ts)
  INLINE_MATH_SOURCE,                           // an inline formula, whole
  "^ {0,3}\\[[^\\]\\n]+\\]:[^\\n]*$",            // a reference link's definition, whole
  "!\\[[^\\]\\n]*\\]\\((?:[^()\\n]|\\([^()\\n]*\\))*\\)", // an image, whole (its address may have parentheses)
  MENTION_RE.source,                            // a mention, whole
  "\\\\\\[\\[|\\\\\\{\\{",                      // an escaped [[ or {{
  `\\{\\{(?:${COLORS})\\\\?\\|`, "\\}\\}",      // the marks of coloured text (its words are translated)
  `==\\{(?:${BACKGROUND_COLORS.join("|")})\\}`, "==", // the marks of a background (文字底色), likewise
  "\\]\\((?:\\\\[^\\s]|[^()\\s\\\\]|\\([^()\\s]*\\))*(?:\\s+\"[^\"\\n]*\")?\\)", // a link's address, escaped parentheses too (its words are translated)
  "\\]\\[[^\\]\\n]*\\]",                          // a reference link's label
  "https?:\\/\\/[^\\s<>()\\[\\]]*[^\\s<>()\\[\\].,;:!?'\"]", // a bare address
  "\\*\\*\\d+:\\d{2}(?::\\d{2})?\\*\\*",        // a transcript line's time
  "<\\/?[A-Za-z][^>\\n]*>",                     // an HTML tag
  "^#{1,6} Transcript[ \\t]*$",                 // the transcript's heading, which the reader looks for
  `^ {0,3}(?:>[ \\t]?)+\\[!(?:${QUOTE_MARKS})\\][ \\t]*$`, // a quote's color line, whole
  `^ {0,3}(?:>[ \\t]?)+\\[!${anyCase("BOOKMARK")}\\][ \\t]+\\S+[ \\t]*$`, // a bookmark's marker and address, whole
  `^ {0,3}(?:>[ \\t]?)+\\[!${anyCase("BOARD")}\\][ \\t]+\\[\\[[A-Za-z0-9_-]{1,64}\\|\\]\\][ \\t]*$`, // an embedded board's line, whole
].join("|"), "gm");

export function protect(source: string): Protected {
  const slots: string[] = [];
  const slot = (s: string) => `⟦${slots.push(s) - 1}⟧`;
  const out: string[] = [];
  const lines = source.split("\n");
  let prose: string[] = [];
  const flush = () => {
    if (prose.length === 0) return;
    out.push(prose.join("\n").replace(INLINE, (m) => slot(m)));
    prose = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const open = FENCE.exec(lines[i]!);
    if (!open) { prose.push(lines[i]!); continue; }
    // a fenced block, to its closing fence (or the end), as one placeholder on its own line
    const mark = open[1]!;
    let j = i + 1;
    while (j < lines.length && !(lines[j]!.trimStart().startsWith(mark[0]!.repeat(mark.length)) && lines[j]!.trim().replace(/[`~]/g, "") === "")) j++;
    const block = lines.slice(i, Math.min(j + 1, lines.length)).join("\n");
    flush();
    out.push(slot(block));
    i = j;
  }
  flush();
  return { text: out.join("\n"), slots };
}

const PLACEHOLDER = /⟦(\d+)⟧/g;

/**
 * what a translation may not bring of its own: the source's links, images, mentions, addresses and tags are
 * placeholders by now, so one here is the model's, and would be shown on the owner's page as if it were the article's.
 * A shape the part itself still has (a broken link of a clipped page, say) may stay, as many times as the part has it.
 */
const OWN_LINKS = new RegExp([
  "!?\\[[^\\]\\n]*\\]\\(",                        // a link or image with an address
  MENTION_RE.source,
  "https?:\\/\\/\\S",
  "<\\/?[A-Za-z][^>\\n]*>",
].join("|"), "gm");

const linkShapes = (s: string) => [...s.matchAll(OWN_LINKS)].length;

/**
 * The translation of `part` (a part of a protected text) with its pieces put back; fails when a placeholder the part
 * has is missing or repeated, or one it has not turns up, or the translation brings a link, image, mention, address
 * or tag of its own (more of them than the part has).
 */
export function restore(translated: string, slots: readonly string[], part: string): { ok: true; text: string } | { ok: false } {
  const expected = new Set([...part.matchAll(PLACEHOLDER)].map((m) => Number(m[1])));
  const seen = new Set<number>();
  for (const m of translated.matchAll(PLACEHOLDER)) {
    const n = Number(m[1]);
    if (!expected.has(n) || seen.has(n)) return { ok: false };
    seen.add(n);
  }
  if (seen.size !== expected.size || linkShapes(translated) > linkShapes(part)) return { ok: false };
  return { ok: true, text: translated.replace(PLACEHOLDER, (_, n: string) => slots[Number(n)]!) };
}

/** a part of a text to translate, and what goes between it and the next part when they are put back together */
export interface Part { text: string; sep: string }

/**
 * a text's parts, whole paragraphs up to `max` characters each. A longer block goes by its lines when it has many (a
 * table, a list: never inside a line) and by its sentences when it is one paragraph, so it is put back as it was.
 */
export function splitForTranslation(text: string, max = 6000): Part[] {
  const blocks = text.split(/\n[ \t]*\n/).map((b) => b.replace(/^\n+|\n+$/g, "")).filter((b) => b.trim() !== "");
  const parts: Part[] = [];
  let current = "";
  const close = (sep: string) => { if (current) { parts.push({ text: current, sep }); current = ""; } };
  const add = (piece: string, sep: string) => {
    if (current && current.length + sep.length + piece.length > max) close(sep);
    current = current ? current + sep + piece : piece;
  };
  for (const block of blocks) {
    if (block.length <= max) { add(block, "\n\n"); continue; }
    close("\n\n");
    const lines = block.includes("\n");
    for (const piece of lines ? block.split("\n") : sentences(block)) add(piece, lines ? "\n" : " ");
    close("\n\n");
  }
  close("");
  if (parts.length > 0) parts[parts.length - 1]!.sep = "";
  return parts;
}

/** a paragraph's sentences, each with its end mark; the spaces between them are where it is split */
function sentences(block: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (const m of block.matchAll(/[.!?。！？]["')\]」』]*[ \t]+/g)) {
    const end = m.index! + m[0].trimEnd().length;
    out.push(block.slice(start, end));
    start = m.index! + m[0].length;
  }
  out.push(block.slice(start));
  return out.filter((s) => s !== "");
}

/** translated parts back into one text, each followed by its part's `sep` (`texts` may stop short of `parts`) */
export function joinTranslated(texts: readonly string[], parts: readonly Pick<Part, "sep">[]): string {
  return texts.map((t, i) => (i < texts.length - 1 ? t + parts[i]!.sep : t)).join("");
}

/** the ids the source mentions that the translation does not */
export function mentionIdsMissing(source: string, translation: string): string[] {
  const ids = (s: string) => new Set([...s.matchAll(MENTION_RE)].map((m) => m[1]!));
  const kept = ids(translation);
  return [...ids(source)].filter((id) => !kept.has(id));
}
