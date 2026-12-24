/**
 * Markdown read as the words a markdown card shows, for labels and search snippets: no heading, quote or list
 * markers, no emphasis, code or link marks, escapes and entities as the characters they stand for. Line by line, so
 * lines keep their places; fenced code stays as it is, and so does the text of a code span.
 *
 * Linear in the length of the text (an article can be megabytes, and the server searches on its main thread), and
 * no lookbehind in the patterns: the web bundle loads them too, and older Safari cannot parse it.
 */
// block marks are indented with spaces (a tab reaches the next multiple of 4), as the cards' renderer (marked) has
// it: a full-width space is text
import { quoteColorOf } from "./quote-color";
import { BOOKMARK_LINE } from "./bookmark";
import { BOARD_EMBED_LINE } from "./board-embed";

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const QUOTE_MARK = /^ {0,3}>/;
const LIST_MARKER = /^ {0,3}(?:[-*+]|(\d{1,9})[.)])(?=[ \t]|$)/;
const TASK = /^\[[ xX]\](?:[ \t]+|$)/;
const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
// any white space after the #s, a full-width space too (marked's \s)
const HEADING = /^ {0,3}(#{1,6})(?:\s|$)/;
const isTableSeparator = (line: string) => /^[\s|:-]+$/.test(line) && line.includes("|") && line.includes("-");

const INLINE_MARK = /[\\`*_~[<&]/;
// link text never spans a bracket, nor an address a second pair of parentheses: linear, whatever the line
const DESTINATION = `\\((?:<[^<>\\n]*>|(?:[^()\\s]|\\([^()\\s]*\\))*)(?:[ \\t]+(?:"[^"\\n]*"|'[^'\\n]*'))?[ \\t]*\\)`;
const IMAGE = new RegExp(`!\\[([^[\\]\\n]*)\\]${DESTINATION}`, "g");
const LINK = new RegExp(`\\[([^[\\]\\n]*)\\]${DESTINATION}`, "g");
// where an escape, a code span, an entity, an autolink or an HTML tag may start
const INLINE_ATOM = /[\\`&<]/g;
const ESCAPABLE = /[!-/:-@[-`{-~]/;
const ENTITY = /&(?:([a-zA-Z][a-zA-Z\d]{1,31})|#(\d{1,7})|#[xX]([\da-fA-F]{1,6}));/y;
// an address (any scheme) or an e-mail address between < and >
const AUTOLINK = /<([a-zA-Z][a-zA-Z\d+.-]{1,31}:[^<>\s]*|[\w.!#$%&'*+/=?^`{|}~-]+@[a-zA-Z\d](?:[a-zA-Z\d-]{0,61}[a-zA-Z\d])?(?:\.[a-zA-Z\d](?:[a-zA-Z\d-]{0,61}[a-zA-Z\d])?)*)>/y;
// the tags the card editor writes where markdown cannot say it (italics running past the end of a link); a typed <
// is saved as &lt;
const HTML_TAG = /<\/?(?:a|b|i|s|u|em|strong|del|ins|mark|code|kbd|sub|sup|small|span|br)(?=[\s/>])[^<>]*>/iy;

const char = String.fromCharCode;
const NAMED = new Map<string, string>(Object.entries({
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: char(0xa0), ensp: char(0x2002), emsp: char(0x2003),
  thinsp: char(0x2009), copy: "©", reg: "®", trade: "™", mdash: "—", ndash: "–", hellip: "…", laquo: "«", raquo: "»",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", middot: "·", bull: "•", times: "×", divide: "÷", deg: "°",
  plusmn: "±", rarr: "→", larr: "←", harr: "↔", uarr: "↑", darr: "↓", rArr: "⇒", lArr: "⇐", hArr: "⇔", euro: "€",
  yen: "¥", pound: "£", cent: "¢", sect: "§", para: "¶",
}));

/** an entity's character, or undefined for a name it does not know (which then reads as it is) */
const decodeEntity = (name?: string, dec?: string, hex?: string) => {
  if (name) return NAMED.get(name);
  const code = dec !== undefined ? Number(dec) : parseInt(hex!, 16);
  const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
  return String.fromCodePoint(valid ? code : 0xfffd);
};

/*
 * While a line's marks come off, each escaped character, code span, entity, link, image, autolink and HTML tag waits
 * as an atom: one private-use character that the line does not have, its text kept aside. So none of them reads as a
 * mark or pairs with one outside it, and whatever its text is (an entity can stand for a private-use character too)
 * it comes back once, as it is. Atoms count as punctuation, as the characters they start and end with do.
 */
const PRIVATE_FIRST = 0xe000;
const PRIVATE_LAST = 0xf8ff;
const PRIVATE_USE = new RegExp(`[${char(PRIVATE_FIRST)}-${char(PRIVATE_LAST)}]`);
const PRIVATE_USES = new RegExp(PRIVATE_USE.source, "g");

interface Atoms {
  /** the character standing for `text`, or undefined when the line has used them all */
  of(text: string): string | undefined;
  has(c: string): boolean;
  /** `s` with each atom's character as the atom's text */
  restore(s: string): string;
}

function atomsFor(line: string): Atoms {
  // the line's own private-use characters (icon fonts, Big5's user-defined characters) stay what they are
  let taken: Set<string> | undefined;
  if (PRIVATE_USE.test(line)) {
    taken = new Set();
    for (const [c] of line.matchAll(PRIVATE_USES)) taken.add(c);
  }
  const texts = new Map<string, string>();
  const chars = new Map<string, string>();
  let next = PRIVATE_FIRST;
  return {
    of(text) {
      const known = chars.get(text);
      if (known !== undefined) return known;
      while (next <= PRIVATE_LAST && taken?.has(char(next))) next++;
      if (next > PRIVATE_LAST) return undefined;
      const c = char(next++);
      chars.set(text, c);
      texts.set(c, text);
      return c;
    },
    has: (c) => texts.size > 0 && texts.has(c),
    restore: (s) => (texts.size ? s.replace(PRIVATE_USES, (c) => texts.get(c) ?? c) : s),
  };
}

// the line's ends count as white space
const isSpace = (c: string) => c === "" || /\s/.test(c);
const isPunct = (c: string) => /[\p{P}\p{S}]/u.test(c);
const isDigit = (c: string) => /\p{Nd}/u.test(c);
// Chinese, Japanese and Korean, their punctuation and full-width forms: for CJK-friendly emphasis, as the cards'
// renderer reads it (marked-cjk-friendly)
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u2e80-\u2fdf\u3000-\u303f\u31c0-\u31ef\ufe10-\ufe19\ufe30-\ufe6b\uff01-\uffee]/u;
const isCjk = (c: string) => CJK.test(c);
const isLowSurrogate = (n: number) => n >= 0xdc00 && n <= 0xdfff;
const charBefore = (s: string, i: number) => (i >= 2 && isLowSurrogate(s.charCodeAt(i - 1)) ? s.slice(i - 2, i) : s.slice(i - 1, i));
const charAfter = (s: string, i: number) => (i < s.length ? String.fromCodePoint(s.codePointAt(i)!) : "");

interface Delimiter {
  ch: string; at: number; length: number; left: number; canOpen: boolean; canClose: boolean;
  prev: Delimiter | null; next: Delimiter | null;
  /** for a ~ run, the side of a strikethrough it is when the ~ runs pair on their own */
  strike?: "open" | "close";
}

const unlink = (d: Delimiter) => {
  if (d.prev) d.prev.next = d.next;
  if (d.next) d.next.prev = d.prev;
};

/** the runs that can open or close, linked in order */
function linked(runs: Delimiter[]): Delimiter | null {
  let first: Delimiter | null = null;
  let last: Delimiter | null = null;
  for (const d of runs) {
    if (!d.canOpen && !d.canClose) continue;
    d.prev = last;
    d.next = null;
    if (last) last.next = d; else first = d;
    last = d;
  }
  return first;
}

/** pairs the linked runs the way CommonMark does (commonmark.js's process emphasis, rule of 3 included) */
function pairUp(first: Delimiter | null, paired?: (opener: Delimiter, closer: Delimiter) => void) {
  // where the search for an opener stops, for each kind of closer: openers at or before it were all tried already
  const bottom: number[] = new Array(14).fill(-1);
  for (let closer = first; closer;) {
    if (!closer.canClose) { closer = closer.next; continue; }
    const kind = closer.ch === "~" ? 11 + closer.length
      : (closer.ch === "*" ? 6 : 0) + (closer.canOpen ? 3 : 0) + (closer.length % 3);
    let opener = closer.prev;
    while (opener && opener.at > bottom[kind]!) {
      const pairs = opener.ch === closer.ch && opener.canOpen && (closer.ch === "~"
        ? opener.length === closer.length
        // the rule of 3
        : !((closer.canOpen || opener.canClose) && closer.length % 3 !== 0 && (opener.length + closer.length) % 3 === 0));
      if (pairs) break;
      opener = opener.prev;
    }
    if (opener && opener.at > bottom[kind]!) {
      paired?.(opener, closer);
      const used = closer.ch === "~" ? closer.left : closer.left >= 2 && opener.left >= 2 ? 2 : 1;
      opener.left -= used;
      closer.left -= used;
      // what lies between them is text now
      opener.next = closer;
      closer.prev = opener;
      if (opener.left === 0) unlink(opener);
      if (closer.left === 0) {
        const next = closer.next;
        unlink(closer);
        closer = next;
      }
    } else {
      bottom[kind] = closer.prev ? closer.prev.at : -1;
      const next = closer.next;
      if (!closer.canOpen) unlink(closer);
      closer = next;
    }
  }
}

/**
 * the marks of emphasis (* and _) and strikethrough (~ and ~~) taken off, delimiter runs paired the way CommonMark
 * pairs them, so a lone * or an _ inside a word stays. Where * or _ meets ~, as the cards' renderer (marked, GFM)
 * reads it: there a ~ is a letter (`前文**~~刪除~~**後文`) but before a run that opens, and a strikethrough's text is
 * read on its own, so a * or _ right inside one starts or ends there (`~~前*重點。*~~`).
 */
function unmark(s: string, isAtom: (c: string) => boolean): string {
  if (!/[*_~]/.test(s)) return s;
  const punct = (c: string) => isAtom(c) || isPunct(c);
  const runs: Delimiter[] = [];
  for (let i = 0; i < s.length;) {
    const ch = s[i]!;
    if (ch !== "*" && ch !== "_" && ch !== "~") { i++; continue; }
    let j = i + 1;
    while (s[j] === ch) j++;
    runs.push({ ch, at: i, length: j - i, left: j - i, canOpen: false, canClose: false, prev: null, next: null });
    i = j;
  }

  // flanking, CommonMark's way with its CJK-friendly amendment (a CJK character next to a run is a boundary, so
  // `**拼字錯誤：**當變數` is bold; github.com/tats-u/markdown-cjk-friendly); the character before a run may count as
  // punctuation for opening and not for closing
  const flank = (d: Delimiter, before: string, after: string, beforeOpens: boolean, beforeCloses: boolean, afterPunct: boolean) => {
    const cjkBefore = isCjk(before);
    const cjkAfter = isCjk(after);
    const leftFlanking = !isSpace(after) && (!afterPunct || cjkAfter || isSpace(before) || beforeOpens || cjkBefore);
    const rightFlanking = !isSpace(before) && (!beforeCloses || cjkBefore || isSpace(after) || afterPunct || cjkAfter);
    // an _ inside a word neither opens nor closes, and neither does a single ~ between digits (3~5 is a range: the
    // article import leaves it unescaped; marked strikes it through, the words read better as they are)
    const inWord = d.ch === "_" || (d.ch === "~" && d.length === 1 && isDigit(before) && isDigit(after));
    d.canOpen = inWord ? leftFlanking && (!rightFlanking || beforeOpens) : leftFlanking;
    d.canClose = inWord ? rightFlanking && (!leftFlanking || afterPunct) : rightFlanking;
  };

  const tildes = runs.filter((d) => d.ch === "~" && d.length <= 2);
  for (const d of tildes) {
    const before = charBefore(s, d.at);
    const after = charAfter(s, d.at + d.length);
    const b = punct(before);
    flank(d, before, after, b, b, punct(after));
  }
  pairUp(linked(tildes), (opener, closer) => {
    opener.strike = "open";
    closer.strike = "close";
  });
  for (const d of tildes) d.left = d.length;

  runs.forEach((d, k) => {
    if (d.ch === "~") return;
    const prev = runs[k - 1];
    const next = runs[k + 1];
    const end = d.at + d.length;
    let before = charBefore(s, d.at);
    let after = charAfter(s, end);
    if (prev?.strike === "open" && prev.at + prev.length === d.at) before = "";
    if (next?.strike === "close" && next.at === end) after = "";
    const b = before !== "~" && punct(before);
    flank(d, before, after, b || before === "~", b, after !== "~" && punct(after));
  });
  pairUp(linked(runs));

  let out = "";
  let at = 0;
  for (const r of runs) {
    out += s.slice(at, r.at) + r.ch.repeat(r.left);
    at = r.at + r.length;
  }
  return out + s.slice(at);
}

/** a code span's text: one space off each side when it has both (so `` `a` `` can show backticks) */
const codeText = (s: string) => (s.length > 2 && s.startsWith(" ") && s.endsWith(" ") && s.trim() ? s.slice(1, -1) : s);

/** the line with its escapes, code spans, entities, autolinks and HTML tags as atoms (left as they are when none are left) */
function withAtoms(line: string, atoms: Atoms): string {
  // backtick runs by length, so finding where a code span closes never reads the rest of the line again
  const runs = new Map<number, number[]>();
  for (let i = line.indexOf("`"); i >= 0; i = line.indexOf("`", i)) {
    let j = i + 1;
    while (line[j] === "`") j++;
    const list = runs.get(j - i);
    if (list) list.push(i); else runs.set(j - i, [i]);
    i = j;
  }
  const seen = new Map<number, number>();
  const closingRun = (length: number, from: number) => {
    const list = runs.get(length) ?? [];
    let k = seen.get(length) ?? 0;
    while (k < list.length && list[k]! < from) k++;
    seen.set(length, k);
    return k < list.length ? list[k]! : -1;
  };

  let out = "";
  let at = 0;
  INLINE_ATOM.lastIndex = 0;
  for (let m = INLINE_ATOM.exec(line); m; m = INLINE_ATOM.exec(line)) {
    const i = m.index;
    let to = i + 1;
    let atom: string | undefined;
    if (m[0] === "\\") {
      if (ESCAPABLE.test(line[i + 1] ?? "")) {
        to = i + 2;
        atom = atoms.of(line[i + 1]!);
      }
    } else if (m[0] === "`") {
      let j = i + 1;
      while (line[j] === "`") j++;
      const close = closingRun(j - i, j);
      to = close >= 0 ? close + j - i : j;
      if (close >= 0) atom = atoms.of(codeText(line.slice(j, close)));
    } else if (m[0] === "&") {
      ENTITY.lastIndex = i;
      const entity = ENTITY.exec(line);
      const text = entity ? decodeEntity(entity[1], entity[2], entity[3]) : undefined;
      if (text !== undefined) {
        to = ENTITY.lastIndex;
        atom = atoms.of(text);
      }
    } else {
      AUTOLINK.lastIndex = i;
      const link = AUTOLINK.exec(line);
      HTML_TAG.lastIndex = i;
      const tag = link ? null : HTML_TAG.exec(line);
      if (link) {
        to = AUTOLINK.lastIndex;
        atom = atoms.of(link[1]!);
      } else if (tag) {
        to = HTML_TAG.lastIndex;
        atom = atoms.of("");
      }
    }
    out += line.slice(at, i) + (atom ?? line.slice(i, to));
    at = to;
    INLINE_ATOM.lastIndex = to;
  }
  INLINE_ATOM.lastIndex = 0;
  return out + line.slice(at);
}

/** one line of inline markdown (no block markers) as text; a backslash inside a code span is just a backslash */
export function inlineMarkdownAsText(line: string): string {
  if (!INLINE_MARK.test(line)) return line;
  const atoms = atomsFor(line);
  let prose = withAtoms(line, atoms);
  // a link's text has its own marks, and a link inside a link is an image's
  if (prose.includes("](")) {
    const linkText = (whole: string, text: string) => atoms.of(atoms.restore(unmark(text, atoms.has))) ?? whole;
    prose = prose.replace(IMAGE, linkText).replace(LINK, linkText);
  }
  return atoms.restore(unmark(prose, atoms.has));
}

/** a table row's cells, split at the bars that are not escaped */
function cells(row: string): string[] {
  const found: string[] = [];
  let cell = "";
  for (let i = 0; i < row.length; i++) {
    if (row[i] === "\\" && i + 1 < row.length) cell += row[i]! + row[++i]!;
    else if (row[i] === "|") { found.push(cell); cell = ""; }
    else cell += row[i];
  }
  return [...found, cell];
}

/** how many cells a table row has (the bars at its ends do not start cells) */
function columns(row: string): number {
  const r = row.trim();
  let n = cells(r).length;
  if (r.startsWith("|")) n--;
  if (r.length > 1 && r.endsWith("|") && !r.endsWith("\\|")) n--;
  return n;
}

// in a table an escaped bar is part of the cell, code spans included
const rowText = (row: string) =>
  cells(row.trim()).map((c) => c.trim()).filter(Boolean).map((c) => inlineMarkdownAsText(c.replace(/\\\|/g, "|"))).join(" ");

/** a heading's text without the #s that may close it (`## 標題 ##`; `C#` keeps its #), as marked reads it */
function headingText(rest: string): string {
  const text = rest.trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end--;
  if (end === text.length) return text;
  const before = text.slice(0, end);
  return !before || before.endsWith(" ") || before.endsWith("\t") ? before.trim() : text;
}

/** an odd number of backslashes at the end: the last one escapes the line break */
const endsInBackslash = (line: string) => {
  let n = 0;
  while (line[line.length - 1 - n] === "\\") n++;
  return n % 2 === 1;
};

const blank = (s: string) => !/[^ \t]/.test(s);

/** how many columns the white space at the start of `s` takes, a tab reaching the next multiple of 4 */
function indentOf(s: string): number {
  let col = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === " ") col++;
    else if (s[i] === "\t") col += 4 - (col % 4);
    else break;
  }
  return col;
}

/** `s` without `n` columns of the white space at its start; what is left of a tab cut in two is spaces */
function dedent(s: string, n: number): string {
  let col = 0;
  let i = 0;
  for (; col < n && i < s.length; i++) {
    if (s[i] === " ") col++;
    else if (s[i] === "\t") {
      const to = col + 4 - (col % 4);
      if (to > n) return " ".repeat(to - n) + s.slice(i + 1);
      col = to;
    } else break;
  }
  return s.slice(i);
}

/** a rule: up to three spaces, then three or more of one of - * _, with only spaces and tabs between them */
function isRule(s: string): boolean {
  let i = 0;
  while (i < 3 && s[i] === " ") i++;
  const mark = s[i];
  if (mark !== "-" && mark !== "*" && mark !== "_") return false;
  let n = 0;
  for (; i < s.length; i++) {
    if (s[i] === mark) n++;
    else if (s[i] !== " " && s[i] !== "\t") return false;
  }
  return n >= 3;
}

interface Item {
  /** how far its lines are indented to go on in it */
  indent: number;
  /** the line after the marker */
  rest: string;
  /** the number it starts with, for a numbered item */
  start?: number;
}

/** the list item `s` starts, if it starts one */
function listItem(s: string): Item | undefined {
  const marker = LIST_MARKER.exec(s);
  if (!marker) return undefined;
  const width = marker[0].length;
  const after = s.slice(width);
  const start = marker[1] === undefined ? undefined : Number(marker[1]);
  if (blank(after)) return { indent: width + 1, rest: "", start };
  // one to four columns of space after the marker; with more, its text is indented code one column in
  const gap = indentOf(after);
  const g = gap <= 4 ? gap : 1;
  return { indent: width + g, rest: dedent(after, g), start };
}

/** a quote, or a list item that its lines are indented to go on in */
interface Container {
  quote: boolean;
  indent: number;
}

// deeper than this, quote and list marks are read as text (so a line of them takes linear time)
const MAX_DEPTH = 32;

/** how many of the open containers `line` goes on in, and the line after their marks */
function continuation(line: string, open: Container[]): { matched: number; rest: string } {
  let rest = line;
  let matched = 0;
  for (const c of open) {
    if (c.quote) {
      const mark = QUOTE_MARK.exec(rest);
      if (!mark) break;
      rest = afterQuoteMark(rest.slice(mark[0].length));
    } else if (blank(rest)) {
      rest = "";
    } else if (indentOf(rest) >= c.indent) {
      rest = dedent(rest, c.indent);
    } else break;
    matched++;
  }
  return { matched, rest };
}

/** a space or a tab after > belongs to the mark */
const afterQuoteMark = (s: string) => (s[0] === " " ? s.slice(1) : s[0] === "\t" ? dedent(s, 1) : s);

/**
 * whether `s` starts a block of its own rather than going on with a paragraph. Right inside the paragraph's
 * container, a list item has to have text, and a numbered one has to start at 1
 */
function startsBlock(s: string, inParagraph: boolean): boolean {
  if (blank(s) || QUOTE_MARK.test(s) || HEADING.test(s) || FENCE.test(s) || isRule(s)) return true;
  const item = listItem(s);
  return item !== undefined && (!inParagraph || (item.rest !== "" && (item.start === undefined || item.start === 1)));
}

interface BlockLine {
  /** a heading's level, 0 for any other line */
  level: number;
  /** "inline": `text` is the line's inline markdown; "row": a table row; "shown": `text` shows as it is */
  kind: "inline" | "row" | "shown";
  text: string;
  /** an underlined heading's inline markdown, all its lines */
  heading?: string;
}

const shown = (text: string): BlockLine => ({ level: 0, kind: "shown", text });

/**
 * each line of `md` without its block marks, worked out as it is asked for. Quotes and list items are containers,
 * as CommonMark has them: a line goes on in a list item when it is indented as far as the item's text, and in a
 * quote when it starts with >; a paragraph also goes on through a line that does neither and starts nothing new
 */
function* blockLines(md: string): Generator<BlockLine> {
  // the line starting at `from` (a line break is \n or \r\n), and where the one after it starts; read as they are
  // needed, so the first lines of an article come without splitting all of it
  const lineAt = (from: number): [string, number] => {
    if (from > md.length) return ["", from];
    const end = md.indexOf("\n", from);
    if (end < 0) return [md.slice(from), md.length + 1];
    return [md.slice(from, end > from && md[end - 1] === "\r" ? end - 1 : end), end + 1];
  };
  const open: Container[] = [];
  // the code block the lines are in, inside open's containers
  let fence: { mark: string; indent: number } | undefined;
  // the line before was a paragraph's (inside all of open's containers), or a table's: its rows go on
  let paragraph = false;
  let paragraphText = "";
  let table = false;
  // the line is the underline (=== or ---) of the heading above it
  let underline = false;
  for (let at = 0; at <= md.length;) {
    const [line, nextAt] = lineAt(at);
    at = nextAt;
    if (underline) {
      underline = false;
      yield shown("");
      continue;
    }
    const { matched, rest: after } = continuation(line, open);
    if (fence) {
      if (matched === open.length) {
        const f = FENCE.exec(after);
        const closes = f !== null && f[1]![0] === fence.mark[0] && f[1]!.length >= fence.mark.length && blank(after.slice(f[0].length));
        if (closes) fence = undefined;
        yield shown(closes ? "" : dedent(after, fence?.indent ?? 0));
        continue;
      }
      // a code block ends with its container
      fence = undefined;
    }
    const lazy = matched < open.length && paragraph && !startsBlock(after, false);
    let rest = after;
    if (!lazy) {
      if (matched < open.length) {
        open.length = matched;
        paragraph = table = false;
      }
      let quoteOpened = false;
      while (open.length < MAX_DEPTH) {
        const quote = QUOTE_MARK.exec(rest);
        if (quote) {
          quoteOpened = true;
          open.push({ quote: true, indent: 0 });
          rest = afterQuoteMark(rest.slice(quote[0].length));
        } else {
          const item = isRule(rest) ? undefined : listItem(rest);
          if (!item || (paragraph && !startsBlock(rest, true))) break;
          open.push({ quote: false, indent: item.indent });
          rest = item.rest.replace(TASK, "");
        }
        paragraph = table = false;
      }
      if (blank(rest)) {
        paragraph = table = false;
        yield shown("");
        continue;
      }
      // a quote's color (`> [!NOTE]`) is not one of its words
      if (quoteOpened && open[open.length - 1]!.quote && quoteColorOf(rest)) {
        yield shown("");
        continue;
      }
      // an embedded board (`> [!BOARD] [[id|]]`, board-embed.ts) is no words of the article's
      if (quoteOpened && open[open.length - 1]!.quote && BOARD_EMBED_LINE.test(rest)) {
        yield shown("");
        continue;
      }
      // a bookmark's marker (`> [!BOOKMARK] <address>`, bookmark.ts) reads as its address
      const bookmark = quoteOpened && open[open.length - 1]!.quote ? BOOKMARK_LINE.exec(rest) : null;
      if (bookmark) {
        paragraph = true;
        yield shown(bookmark[1]!);
        continue;
      }
      // (```code``` on one line is a code span: a backtick fence's info string has no backticks)
      const f = FENCE.exec(rest);
      if (f && !(f[1]![0] === "`" && rest.slice(f[0].length).includes("`"))) {
        fence = { mark: f[1]!, indent: indentOf(rest) };
        paragraph = table = false;
        yield shown("");
        continue;
      }
      if (table && rest.includes("|")) {
        yield { level: 0, kind: "row", text: rest };
        continue;
      }
      table = false;
      // indented code; inside a paragraph, an indented line goes on with it
      if (!paragraph && indentOf(rest) >= 4) {
        yield shown(dedent(rest, 4));
        continue;
      }
    }
    const next = continuation(lineAt(at)[0], open);
    if (!lazy) {
      // a table: a row of cells right above a separator row with as many
      if (rest.includes("|") && next.matched === open.length && isTableSeparator(next.rest) && columns(rest) === columns(next.rest)) {
        table = true;
        paragraph = false;
        yield { level: 0, kind: "row", text: rest };
        yield shown("");
        at = lineAt(at)[1];
        continue;
      }
      if (isRule(rest)) {
        paragraph = false;
        yield shown("");
        continue;
      }
      const heading = HEADING.exec(rest);
      if (heading) {
        paragraph = false;
        yield { level: heading[1]!.length, kind: "inline", text: headingText(rest.slice(heading[0].length)) };
        continue;
      }
    }
    let text = rest.replace(/^[ \t]+/, "");
    let level = 0;
    // under a paragraph, === or --- makes it a heading; past the end of a list item only ===, of a quote never
    const mark = SETEXT_UNDERLINE.exec(next.rest)?.[1]?.[0];
    const underlined = mark !== undefined
      && (next.matched === open.length || (mark === "=" && open.slice(next.matched).every((c) => !c.quote)));
    if (underlined) {
      level = mark === "=" ? 1 : 2;
      underline = true;
    } else if (endsInBackslash(text) && !startsBlock(next.rest, next.matched === open.length)) {
      // a line break inside the paragraph
      text = text.slice(0, -1);
    }
    paragraphText = paragraph ? `${paragraphText}\n${text}` : text;
    paragraph = !underlined;
    yield level ? { level, kind: "inline", text, heading: paragraphText } : { level, kind: "inline", text };
  }
}

/** the lines of `md` as text (see markdownAsText), one for each line, worked out as they are asked for */
export function* markdownLines(md: string): Generator<string> {
  for (const line of blockLines(md)) {
    yield line.kind === "inline" ? inlineMarkdownAsText(line.text) : line.kind === "row" ? rowText(line.text) : line.text;
  }
}

/**
 * the headings of `md` in order, as the cards' renderer makes them (in quotes and list items too, none in code
 * blocks, empty ones included): each one's level and its inline markdown, for inlineMarkdownAsText to read
 */
export function* markdownHeadings(md: string): Generator<{ level: number; text: string }> {
  for (const line of blockLines(md)) if (line.level) yield { level: line.level, text: line.heading ?? line.text };
}

/** markdown as the words it shows: for labels and snippets, never for anything stored */
export const markdownAsText = (md: string): string => Array.from(markdownLines(md)).join("\n");
