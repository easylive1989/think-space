import { parseHTML } from "linkedom";
import { Defuddle } from "defuddle/node";
import { LITERAL_MARKUP, literalText, type ClipNote } from "@think/shared";
import { ImportError } from "../../application/page-reader";
import { X_POST_ID, xPostAddress, xPostPage } from "./x-page";

export interface ExtractedArticle {
  /** empty when the page names none (or only its own address): who saves it falls back on what it knows */
  title: string;
  markdown: string;
  /** x_unrecognized: an X post's address, but its post was not found in the page (X may have changed its markup) */
  note?: ClipNote;
}

const SELECTION_ID = "think-clip-selection";
// a selection is kept whole, as the person chose it: nothing is scored away
const KEEP_ALL = {
  contentSelector: `#${SELECTION_ID}`, removeExactSelectors: false, removePartialSelectors: false,
  removeHiddenElements: false, removeLowScoring: false, removeSmallImages: false,
} as const;

/**
 * Page text and code never become a mention ([[…]]) or a colour ({{red|…}}). In code a zero-width space keeps the
 * brackets apart (code is never escaped), taken over the whole block: a highlighter puts each bracket in a span of its
 * own. Defuddle drops that space from prose, so prose is escaped after (defuseMarkdown).
 */
function defuseText(document: Document) {
  for (const el of document.querySelectorAll("pre, code")) {
    if (el.tagName === "PRE" && el.querySelector("code")) continue;
    const text = el.textContent ?? "";
    if (LITERAL_MARKUP.test(text)) el.textContent = literalText(text);
  }
  const walker = document.createTreeWalker(document.body ?? document.documentElement, 4 /* NodeFilter.SHOW_TEXT */);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue ?? "";
    if (LITERAL_MARKUP.test(text)) node.nodeValue = literalText(text);
  }
  for (const el of document.querySelectorAll("[alt], [title]")) {
    for (const name of ["alt", "title"]) {
      const value = el.getAttribute(name);
      if (value && LITERAL_MARKUP.test(value)) el.setAttribute(name, literalText(value));
    }
  }
}

/** links within the page go nowhere in the reader; only web links are kept, as when a page is saved by its address */
function keepWebLinks(document: Document, base: string) {
  for (const a of document.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href")!.trim();
    let url: URL | undefined;
    try { url = href.startsWith("#") ? undefined : new URL(href, base); } catch { /* not an address */ }
    if (url && (url.protocol === "http:" || url.protocol === "https:")) a.setAttribute("href", url.href);
    else a.removeAttribute("href");
  }
}

/**
 * what is left of [[, {{ or =={ is prose (code was defused before), escaped as the reader shows it: [\[, {\{ and
 * =\={ (not a background, 文字底色)
 */
const defuseMarkdown = (markdown: string) =>
  markdown.replace(/\[(?=\[)/g, "[\\").replace(/\{(?=\{)/g, "{\\").replace(/=(?==\{)/g, "=\\");

/** a title that is only a web address says nothing */
const isAddress = (title: string) => /^https?:\/\/\S+$/i.test(title);

/**
 * the title the page gives itself, for when Defuddle finds none: it passes over one beginning with a hashtag
 * ("#DeClaude…") or with braces, as a template's leftover
 */
function ownTitle(document: Document): string {
  const said = [
    document.querySelector('meta[property="og:title"]')?.getAttribute("content"),
    document.querySelector('meta[name="twitter:title"]')?.getAttribute("content"),
    document.querySelector("title")?.textContent,
    document.querySelector("h1")?.textContent,
  ];
  return said.map((s) => (s ?? "").replace(/\s+/g, " ").trim()).find((s) => /[\p{L}\p{N}]/u.test(s) && !isAddress(s)) ?? "";
}

async function defuddle(html: string, url: string, options: object, whole = false) {
  let { document } = parseHTML(html);
  // a post on X: only that post, from X's own markup (Defuddle's X extractors look for marks X no longer draws)
  const post = whole ? xPostPage(document as unknown as Document, url) : null;
  if (post) {
    ({ document } = parseHTML(post));
    options = { ...KEEP_ALL, contentSelector: `#${X_POST_ID}` };
  }
  // left to Defuddle, which finds no X post either: what it keeps may be X's buttons and other posts
  const note: ClipNote | undefined = whole && !post && xPostAddress(url) ? "x_unrecognized" : undefined;
  const own = ownTitle(document as unknown as Document); // before Defuddle takes the page apart
  defuseText(document as unknown as Document);
  keepWebLinks(document as unknown as Document, url);
  // useAsync: false, so a clip never makes the server fetch anything (third-party transcripts and the like)
  const found = await Defuddle(document as unknown as Document, url, { ...options, url, markdown: true, useAsync: false });
  const markdown = defuseMarkdown((found.content ?? "").trim());
  if (!markdown) throw new ImportError("no_content");
  const named = found.title?.trim() ?? "";
  return { found, markdown, note, title: named && !isAddress(named) ? named : own };
}

/**
 * The readable part of a page the browser has drawn, picked out the way Obsidian Web Clipper does (Defuddle, its
 * markdown included); throws ImportError("no_content") without one.
 */
export async function clipPage(html: string, url: string): Promise<ExtractedArticle> {
  const { found, markdown, note, title } = await defuddle(html, url, {}, true);
  // Defuddle names the site by its domain, or by the author, when the page does not; the address is kept anyway
  const author = found.author?.trim();
  const site = found.site?.trim();
  const credit = [author, site === found.domain || site === author ? "" : site].filter(Boolean).map(literalText).join(" · ");
  return {
    title,
    markdown: credit ? `*${credit.replace(/[*_\\]/g, "\\$&")}*\n\n${markdown}\n` : `${markdown}\n`,
    ...(note ? { note } : {}),
  };
}

/** a piece of a page the person selected, all of it, as markdown; throws ImportError("no_content") when it has no text */
export async function clipSelection(html: string, url: string): Promise<string> {
  const page = `<!doctype html><html><head></head><body><div id="${SELECTION_ID}">${html}</div></body></html>`;
  return `${(await defuddle(page, url, KEEP_ALL)).markdown}\n`;
}
