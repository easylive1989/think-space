import { Editor, type Extensions } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import Image from "@tiptap/extension-image";
import Paragraph from "@tiptap/extension-paragraph";
import { Markdown, type MarkdownExtensionOptions } from "@tiptap/markdown";
import { Marked, type TokenizerAndRendererExtension } from "marked";
import markedCjkFriendly from "marked-cjk-friendly";
import Blockquote from "@tiptap/extension-blockquote";
import DOMPurify from "dompurify";
import { BACKGROUND_COLORS, TEXT_COLORS, BACKGROUND_RE, BOARD_EMBED_QUOTE, COLOR_RE, styledRuns, QUOTE_COLORS, boardEmbedOf, bookmarkOf, quoteColorOf, quoteMark, type QuoteColor } from "@think/shared";
import { BoardEmbedNode } from "./board-embed-node";
import { BookmarkNode, bookmarkHtml } from "./bookmark-node";
import { MENTION_RE, MentionLink } from "./mention-link";
import { asStored, escapeHtml, mentionLink, textWithMentions, type MentionView } from "./mention-html";
import { TextColorMark } from "./text-color-mark";
import { TextBackgroundMark } from "./text-background-mark";
import { CompositionGuard } from "./composition-guard";
import { inlineMathAt, mathBlockAt } from "@think/shared";
import { addressAt, isOutsideAddress } from "./text-links";
import { MathBlock, MathInline, mathHtml } from "./math-node";

/**
 * Draws a formula's LaTeX (文章裡的數學公式): its HTML (MathML), or why it cannot be read. Only the article's page
 * has one, loaded with the first formula (cards/math-loader.ts); without it a formula shows its source.
 */
export type MathRenderer = (tex: string, display: boolean) => { html: string } | { error: string };

/** an article's video, uploaded to the site: written in markdown as an image, shown as a player */
export const isVideoSrc = (src: string | null | undefined) => !!src && /^\/api\/videos\/[A-Za-z0-9_-]{1,64}$/.test(src);
const videoTag = (src: string) => `<video src="${src}" controls="" preload="metadata"></video>`;

/**
 * an article's 互動頁 (an uploaded HTML page, 2026-11-21): written in markdown as an image, framed sandboxed. Its
 * scripts run in an opaque origin (no allow-same-origin), never as the site; the page is sent sandboxed too
 */
export const isPageSrc = (src: string | null | undefined) => !!src && /^\/api\/pages\/[A-Za-z0-9_-]{1,64}$/.test(src);
const PAGE_FRAME = { class: "article-page", sandbox: "allow-scripts", loading: "lazy", referrerpolicy: "no-referrer" };
const pageTag = (src: string, title: string) => `<iframe src="${src}" title="${escapeAttr(title)}"></iframe>`;
const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** the image node, which plays the site's videos (same markdown, `![說明](/api/videos/<id>)`) */
const ArticleImage = Image.extend({
  parseHTML() {
    return [{ tag: "img[src]" }, { tag: "video[src]" }, { tag: "iframe[src]", getAttrs: (el) => ({ src: el.getAttribute("src"), alt: el.getAttribute("title") }) }];
  },
  renderHTML({ HTMLAttributes }) {
    if (isVideoSrc(HTMLAttributes.src)) return ["video", { src: HTMLAttributes.src, controls: "", preload: "metadata" }];
    if (isPageSrc(HTMLAttributes.src)) return ["iframe", { src: HTMLAttributes.src, title: HTMLAttributes.alt ?? "", ...PAGE_FRAME }];
    return ["img", HTMLAttributes];
  },
});

/**
 * TipTap's paragraph lifts a picture alone in its paragraph out of it, for block images; ours are inline, so that
 * would open the article as a document the editor rejects (a picture straight in the doc), where pasting or uploading
 * another picture does nothing. A picture on a line of its own stays in its paragraph.
 */
const ArticleParagraph = Paragraph.extend({
  parseMarkdown: (token, helpers) => {
    const tokens = token.tokens ?? [];
    if (tokens.length === 1 && tokens[0]!.type === "image") return helpers.createNode("paragraph", undefined, helpers.parseInline(tokens));
    return Paragraph.config.parseMarkdown!.call(undefined as never, token, helpers);
  },
});

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    quoteColor: {
      /** the color of the quote the cursor is in; null is the default gray */
      setQuoteColor: (color: QuoteColor | null) => ReturnType;
    };
  }
}

/** a quote whose first line is a color's marker: the color, and the quote's markdown after that line */
function coloredQuote(text: string): { color: QuoteColor; rest: string } | null {
  const end = text.indexOf("\n");
  const color = quoteColorOf(end < 0 ? text : text.slice(0, end));
  if (!color || end < 0) return null;
  const rest = text.slice(end + 1);
  return rest.trim() ? { color, rest } : null;
}

/** an embedded board's quote as the reader's renderer has it (renderMarkdown keeps its mention as the id) */
const BOARD_IN_PAGE = /^\[!BOARD\] board:([A-Za-z0-9_-]{1,64})$/i;

const quoteAttrs = (color: QuoteColor) => ({ class: `quote-${color}`, "data-quote": color });

/** a quote with a color (GitHub's `> [!NOTE]`, shared/src/quote-color.ts), kept when an article is edited */
const ArticleQuote = Blockquote.extend({
  addAttributes: () => ({
    color: {
      default: null,
      parseHTML: (el) => {
        const color = (el as HTMLElement).dataset.quote as QuoteColor | undefined;
        return color && QUOTE_COLORS.includes(color) ? color : null;
      },
      renderHTML: (attrs) => (attrs.color ? quoteAttrs(attrs.color as QuoteColor) : {}),
    },
  }),
  parseMarkdown: (token, helpers) => {
    // a bookmark (`> [!BOOKMARK] <address>`, 文章的書籤) is a block of its own
    const bookmark = bookmarkOf((token as { text?: string }).text ?? "");
    if (bookmark) return helpers.createNode("bookmark", { ...bookmark, image: bookmark.image ?? null });
    // a board embedded (`> [!BOARD] [[<space id>|]]`, 文章裡的白板) is a block of its own
    const board = boardEmbedOf((token as { text?: string }).text ?? "");
    if (board) return helpers.createNode("boardEmbed", { space: board });
    const parseBlocks = helpers.parseBlockChildren ?? helpers.parseChildren;
    const tokens = token.tokens ?? [];
    const children = parseBlocks(tokens);
    const first = tokens[0]?.type === "paragraph" ? tokens[0].text ?? "" : "";
    const end = first.indexOf("\n");
    const color = quoteColorOf(end < 0 ? first : first.slice(0, end));
    if (!color) return helpers.createNode("blockquote", undefined, children);
    // the marker's line comes off the quote's first paragraph; the rest of it reads as it was written
    if (end >= 0) children[0] = helpers.createNode("paragraph", undefined, helpers.parseInline(helpers.tokenizeInline!(first.slice(end + 1))));
    else children.shift();
    // a marker and nothing else is an ordinary quote of those words, as on the page
    if (children.length === 0) return helpers.createNode("blockquote", undefined, parseBlocks(tokens));
    return helpers.createNode("blockquote", { color }, children);
  },
  renderMarkdown: (node, h, ctx) => {
    const body = Blockquote.config.renderMarkdown!.call(undefined as never, node, h, ctx);
    const color = node.attrs?.color as QuoteColor | null | undefined;
    return color && body ? `> ${quoteMark(color)}\n${body}` : body;
  },
  addCommands() {
    return {
      ...this.parent?.(),
      setQuoteColor: (color) => ({ commands }) => commands.updateAttributes("blockquote", { color }),
    };
  },
});

/**
 * CommonMark leaves `**` as it is where it closes after punctuation and before a letter, which Chinese writes all the
 * time (`**拼字錯誤：**當變數`); CJK-friendly emphasis (marked-cjk-friendly, ADR 0096) counts a CJK character next to
 * the marks as a word boundary. The reader's parser and the editor's both have it, so a card reads the same in each
 */
const cjkFriendly = markedCjkFriendly();

// tables come from AI-written markdown (think CLI) as often as from the owner; no column resizing on a card.
// Images are inline, as in markdown, so one inside a list item or beside text survives an edit.
// Each editor has a parser of its own (TipTap's default is marked's shared one, which every editor adds its tokens to);
// typed as marked's module, TipTap uses only what an instance has (Lexer, defaults, lexer, use, setOptions)
const editorParser = () => new Marked(cjkFriendly) as unknown as MarkdownExtensionOptions["marked"];
export const editorExtensions = (): Extensions => [
  StarterKit.configure({ paragraph: false, blockquote: false }), ArticleParagraph, ArticleQuote, TableKit.configure({ table: { resizable: false } }), ArticleImage.configure({ inline: true }), BookmarkNode, BoardEmbedNode, MathInline, MathBlock, Markdown.configure({ marked: editorParser() }), MentionLink, TextColorMark, TextBackgroundMark, CompositionGuard,
];

export type { MentionView } from "./mention-html";

const mentionLinks = (s: string, view: MentionView) =>
  s.replace(MENTION_RE, (_, id: string, label: string) => mentionLink(id, label, view));

export function mentionIds(text: string): string[] {
  return [...new Set([...text.matchAll(MENTION_RE)].map((m) => m[1]!))];
}

// data-color lets the editor read the color back from copied HTML
const colorSpan = (color: string, inner: string) => `<span class="tc tc-${color}" data-color="${color}">${inner}</span>`;
const COLOR_AT_START = new RegExp(`^(?:${COLOR_RE.source})`);

/** `{{red|…}}` as an inline token, so markdown inside it still renders and code spans keep it literal */
const textColor: TokenizerAndRendererExtension = {
  name: "textColor",
  level: "inline",
  start: (src) => src.indexOf("{{"),
  tokenizer(src) {
    const m = COLOR_AT_START.exec(src);
    if (!m) return undefined;
    return { type: "textColor", raw: m[0], color: m[1], tokens: this.lexer.inlineTokens(m[2]!) };
  },
  renderer(token) {
    return colorSpan(token.color, this.parser.parseInline(token.tokens ?? []));
  },
};
// data-background lets the editor read the background back from copied HTML
const backgroundSpan = (color: string, inner: string) => `<span class="tb tb-${color}" data-background="${color}">${inner}</span>`;
const BACKGROUND_AT_START = new RegExp(`^(?:${BACKGROUND_RE.source})`);

/** `=={yellow}…==` (文字底色) as an inline token, like the text color */
const textBackground: TokenizerAndRendererExtension = {
  name: "textBackground",
  level: "inline",
  start: (src) => { const i = src.indexOf("=={"); return i < 0 ? undefined : i; },
  tokenizer(src) {
    const m = BACKGROUND_AT_START.exec(src);
    if (!m) return undefined;
    return { type: "textBackground", raw: m[0], color: m[1], tokens: this.lexer.inlineTokens(m[2]!) };
  },
  renderer(token) {
    return backgroundSpan(token.color, this.parser.parseInline(token.tokens ?? []));
  },
};
/** `$…$` and `$$…$$` (shared/src/math.ts), drawn by `math` once it has come, their source until then */
const mathTokens = (math?: MathRenderer): TokenizerAndRendererExtension[] => [
  {
    name: "mathBlock",
    level: "block",
    start: (src) => { const i = src.search(/^ {0,3}\$\$/m); return i < 0 ? undefined : i; },
    tokenizer(src) {
      const m = mathBlockAt(src);
      return m ? { type: "mathBlock", raw: m.raw, tex: m.tex } : undefined;
    },
    renderer: (token) => mathHtml(token.tex, true, math),
  },
  {
    name: "mathInline",
    level: "inline",
    start: (src) => { const i = src.indexOf("$"); return i < 0 ? undefined : i; },
    tokenizer(src) {
      const m = inlineMathAt(src);
      return m ? { type: "mathInline", raw: m.raw, tex: m.tex } : undefined;
    },
    renderer: (token) => mathHtml(token.tex, false, math),
  },
];

const markedWith = (code?: CodeHighlighter, math?: MathRenderer): Marked => {
  const m: Marked = new Marked(cjkFriendly, {
  extensions: [textColor, textBackground, ...mathTokens(math)],
  renderer: {
    // a colored quote without its marker's line; false: marked's own <blockquote>
    blockquote({ text }) {
      const bookmark = bookmarkOf(text);
      if (bookmark) return bookmarkHtml(bookmark);
      // a board embedded: a place the reader draws it in (reader/BoardEmbed.tsx), its id alone
      const board = BOARD_IN_PAGE.exec(text.trim());
      if (board) return `<div class="board-embed" data-board-embed="${board[1]}"></div>\n`;
      const quote = coloredQuote(text);
      if (!quote) return false;
      return `<blockquote class="quote-${quote.color}" data-quote="${quote.color}">\n${this.parser.parse(m.lexer(quote.rest))}</blockquote>\n`;
    },
    // false: marked's own <img>
    image({ href, text }) {
      return isVideoSrc(href) ? videoTag(href) : isPageSrc(href) ? pageTag(href, text) : false;
    },
    // false: marked's own <pre><code>, uncolored
    ...(code ? {
      code({ text, lang }: { text: string; lang?: string }) {
        // (ends in a line break, as marked's own does)
        const shown = code(text.replace(/\n$/, ""), (lang ?? "").trim().split(/\s+/)[0] || undefined);
        if (!shown) return false;
        return `<pre><code class="hljs language-${escapeHtml(shown.language)}">${shown.html}\n</code></pre>\n`;
      },
    } : {}),
  },
  });
  return m;
};
const marked = markedWith();

/**
 * Colors a code block's words by its language (the fence's ```python, or a guess): its HTML, every character of
 * the code kept as it was, or null to leave it plain. Only the article reader has one (loaded with it, not the canvas).
 */
export type CodeHighlighter = (code: string, lang: string | undefined) => { html: string; language: string } | null;
/** a parser for each pair of a highlighter and a formula renderer (each is one function, loaded once) */
const parsers = new Map<CodeHighlighter | undefined, Map<MathRenderer | undefined, Marked>>();

/**
 * On top of DOMPurify's defaults (no scripts, event handlers or javascript: urls): no form controls, which could pose
 * as the site's own (the password box), and no inline styles, ids or names, which could cover the page or clobber
 * `document.getElementById` / `window.<name>` lookups. The one control kept is a task list's checkbox (`- [ ]`),
 * which marked renders as a disabled input.
 */
const SANITIZE = {
  // style: a style sheet in an article would style the whole page (hide the site's own parts, draw over them)
  FORBID_TAGS: ["form", "button", "select", "option", "textarea", "style"],
  FORBID_ATTR: ["style", "id", "name"],
  // an article's 互動頁 alone (afterSanitizeAttributes below)
  ADD_TAGS: ["iframe"],
};
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  // a bookmark, and a sticky note's link, opens its page in a new tab, which has no hold on this one (DOMPurify drops
  // target otherwise)
  if (node.nodeName === "A" && (node.hasAttribute("data-bookmark") || node.classList.contains("card-link"))) {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
    return;
  }
  if (node.nodeName !== "IFRAME") return;
  const src = node.getAttribute("src");
  const title = node.getAttribute("title") ?? "";
  // another site's page, a data: or srcdoc document, the site's own anything else: gone
  if (!isPageSrc(src)) { node.remove(); return; }
  // only the attributes set here, nothing inside, whatever the markdown had
  for (const attr of [...node.attributes]) node.removeAttribute(attr.name);
  node.replaceChildren();
  node.setAttribute("src", src!);
  node.setAttribute("title", title);
  for (const [name, value] of Object.entries(PAGE_FRAME)) node.setAttribute(name, value);
});
DOMPurify.addHook("uponSanitizeElement", (node, data) => {
  // a frame naming a custom element (is="…") is not one of ours: its name would be written back however it is wiped
  if (data.tagName === "iframe" && node instanceof Element && node.hasAttribute("is")) { node.remove(); return; }
  if (data.tagName !== "input" || !(node instanceof Element)) return;
  if (node.getAttribute("type")?.toLowerCase() !== "checkbox") node.remove();
  else node.setAttribute("disabled", "");
});

/** Markdown card body as HTML; sanitized because stored text may contain anything. */
export function renderMarkdown(md: string, view: MentionView = asStored, code?: CodeHighlighter, math?: MathRenderer): string {
  let m = marked;
  if (code || math) {
    const byMath = parsers.get(code) ?? new Map<MathRenderer | undefined, Marked>();
    parsers.set(code, byMath);
    m = byMath.get(math) ?? markedWith(code, math);
    byMath.set(math, m);
  }
  // an embedded board's mention stays its id, read by the quote's renderer above (a mention is a link by then)
  const html = m.parse(mentionLinks(md.replace(BOARD_EMBED_QUOTE, "$1[!BOARD] board:$2"), view), { async: false });
  return DOMPurify.sanitize(html, SANITIZE);
}

/** what the sticky note being drawn shows its mentions as: its parser is made once, and parses in one go */
let stickyView: MentionView = asStored;
const MENTION_AT_START = new RegExp(`^(?:${MENTION_RE.source})`);

/** `[[id|label]]` in a sticky note as a token of its own, so nothing in its label is read as markdown */
const stickyMention: TokenizerAndRendererExtension = {
  name: "stickyMention",
  level: "inline",
  start: (src) => { const i = src.indexOf("[["); return i < 0 ? undefined : i; },
  tokenizer(src) {
    const m = MENTION_AT_START.exec(src);
    return m ? { type: "stickyMention", raw: m[0], id: m[1], label: m[2] } : undefined;
  },
  renderer: (token) => mentionLink(token.id, token.label, stickyView),
};

/**
 * A sticky note's markdown (docs/adr/0128): as an article's, but what a note's plain text had before it was read as
 * markdown stays: a line break is a line break, HTML is the words typed, `3~5` is a range, and a line under a text
 * or an indented one is no heading and no code. No math, no picture (one links to its address, so a board never
 * loads another site's: docs/adr/0124).
 */
const stickyMarked = new Marked(cjkFriendly, {
  breaks: true,
  extensions: [stickyMention, textColor, textBackground],
  // a * inside a mention's name or a colored part ends no bold around it
  hooks: {
    emStrongMask: (src) => [MENTION_RE, COLOR_RE, BACKGROUND_RE].reduce((s, re) => s.replace(re, (m) => "a".repeat(m.length)), src),
  },
  tokenizer: {
    // undefined: not this token, read on as text (false would be marked's own)
    code: () => undefined,
    html: () => undefined,
    tag: () => undefined,
    def: () => undefined,
    lheading: () => undefined,
    // only a code block that is closed: a note that only draws a line of ~~~ keeps its words
    fences(src) {
      const open = /^ {0,3}(`{3,}|~{3,})([^\n]*)\n/.exec(src);
      if (!open || open[2]!.includes(open[1]![0]!)) return undefined;
      return new RegExp(`\\n {0,3}${open[1]!}+ *(?:\\n|$)`).test(src.slice(open[0].length - 1)) ? false : undefined;
    },
    // a year that begins a line (`2024. `) is no list
    list: (src) => (/^ {0,3}\d{4}/.test(src) ? undefined : false),
    del: (src) => (src.startsWith("~~") ? false : undefined),
    url(src) {
      const url = addressAt(src);
      return url ? { type: "link", raw: url, href: url, text: url, tokens: [{ type: "text", raw: url, text: url, escaped: false }] } : undefined;
    },
  },
  renderer: {
    // the numbers as they were typed (`1. 3. 7.`), not counted again
    list(token) {
      const tag = token.ordered ? "ol" : "ul";
      const items = token.items.map((item) => {
        const n = token.ordered && /^\s*(\d+)/.exec(item.raw)?.[1];
        const html = this.listitem(item);
        return n ? html.replace(/^<li>/, `<li value="${n}">`) : html;
      });
      return `<${tag}>\n${items.join("")}</${tag}>\n`;
    },
    // opened in a new tab, which has no hold on this one (the sanitizer adds that); the browser never drags the address
    link({ href, raw, tokens }) {
      if (!isOutsideAddress(href)) {
        const end = raw.lastIndexOf("](");
        return raw[0] === "[" && end > 0 ? `[${this.parser.parseInline(tokens)}${escapeHtml(raw.slice(end))}` : escapeHtml(raw);
      }
      return `<a class="card-link" href="${escapeHtml(href)}" draggable="false">${this.parser.parseInline(tokens)}</a>`;
    },
    image({ href, raw, text }) {
      if (!isOutsideAddress(href)) return escapeHtml(raw);
      return `<a class="card-link" href="${escapeHtml(href)}" draggable="false">${escapeHtml(text || href)}</a>`;
    },
  },
});

/**
 * a line colored whole, its mark inside the color (`{{red|- 項目}}`, as the editor writes it): the mark goes out in
 * front, or the line would be no list item
 */
const COLORED_MARK = new RegExp(
  `^((?:\\{\\{(?:${TEXT_COLORS.join("|")})\\||==\\{(?:${BACKGROUND_COLORS.join("|")})\\})+)( {0,3}(?:#{1,6}|[-*+]|\\d{1,9}[.)]|>) +(?:\\[[ xX]\\] +)?)(?!\\}\\}|==)(?=\\S)`, "gm");
const BAR_IN_MARK = new RegExp(`(\\[\\[[A-Za-z0-9_-]{1,64}|\\{\\{(?:${TEXT_COLORS.join("|")}))\\|`, "g");
/** the line under a table's header, in a quote too */
const TABLE_RULE = /^[ >]*[|:-][ |:-]*$/;

/** in a table, the bar of a mention or a color would end its cell: written `\\|`, as an article has it */
function escapeTableBars(md: string): string {
  if (!md.includes("|")) return md;
  const lines = md.split("\n");
  for (let i = 1; i < lines.length; i++) {
    if (!TABLE_RULE.test(lines[i]!) || !lines[i]!.includes("|") || !lines[i]!.includes("-")) continue;
    lines[i - 1] = lines[i - 1]!.replace(BAR_IN_MARK, "$1\\|");
    for (i++; i < lines.length && lines[i]!.includes("|"); i++) lines[i] = lines[i]!.replace(BAR_IN_MARK, "$1\\|");
  }
  return lines.join("\n");
}

/**
 * text no one writes as a note, which would hold the page for seconds: quotes or lists dozens deep on one line,
 * thousands of marks. Drawn as it is written
 */
const TOO_DEEP = /^(?: *(?:>|[-*+] |\d{1,9}[.)] )){33}/m;
const tooMuch = (text: string) => TOO_DEEP.test(text) || (text.length > 3000 && (text.match(/[*_~`[\]()]/g)?.length ?? 0) > 3000);

/** the words or a line it draws: false for a note that is only a mark (`#`), which would be drawn blank */
const showsSomething = (html: string) => /<(?:hr|input|li)\b/.test(html) || html.replace(/<[^>]*>/g, "").trim() !== "";

/**
 * whether a text may have anything markdown reads: most notes are a few plain lines, drawn without a parser, as a
 * board draws hundreds at once
 */
const MAY_BE_MARKED = /[\\`*_~#>[{|=&]|^[ \t]|[ \t]$|^[-+]|^\d+[.)]|^$|https?:\/\//im;

/**
 * A sticky note's text as HTML: its markdown, mentions, colors and links; with a title (便利貼的標題, plain text), that
 * first in a line of its own, bold (styles.css .card-title)
 */
export function renderSticky(text: string, view: MentionView = asStored, title?: string): string {
  const head = title ? `<div class="card-title">${escapeHtml(title)}</div>` : "";
  if (!MAY_BE_MARKED.test(text)) return `${head}<p>${escapeHtml(text).replace(/\n/g, "<br>")}</p>`;
  if (tooMuch(text)) return head + renderQuoted(text, view);
  const md = escapeTableBars(text.replace(COLORED_MARK, "$2$1"));
  stickyView = view;
  try {
    const html = DOMPurify.sanitize(stickyMarked.parse(md, { async: false }), SANITIZE).trim();
    return head + (showsSomething(html) ? html : renderQuoted(text, view));
  } finally {
    stickyView = asStored;
  }
}

/** a highlight's words as they are written: escaped, line breaks kept, mentions linked, colored spans wrapped */
export function renderQuoted(text: string, view: MentionView = asStored): string {
  // line by line, as markers never cross a line
  return text.split("\n").map((line) => styledRuns(line).map((run) => {
    let html = textWithMentions(run.text, view);
    if (run.color) html = colorSpan(run.color, html);
    if (run.background) html = backgroundSpan(run.background, html);
    return html;
  }).join("")).join("<br>");
}

/** markdown -> editor -> markdown, as an edit without changes would store it */
export function roundTripMarkdown(md: string): string {
  const editor = new Editor({ extensions: editorExtensions(), content: md, contentType: "markdown" });
  try {
    return editor.getMarkdown();
  } finally {
    editor.destroy();
  }
}
