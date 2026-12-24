/**
 * 互動頁 (docs/superpowers/specs/2026-11-21-interactive-pages-design.md): a self-contained HTML page a skill made on
 * the owner's computer (a Minicharts chart, an Anatomy figure), kept as uploaded and sent back only sandboxed, its
 * scripts unable to reach the site or the network. Never parsed beyond these checks.
 */

/** Anatomy's biggest example is 1.6 MB */
export const HTML_PAGE_MAX_BYTES = 5_000_000;
const HTML_PAGE_TITLE_MAX = 200;
const DEFAULT_HTML_PAGE_TITLE = "互動頁";

export type HtmlPageProblem = "too_large" | "not_html";

const BOM = [0xef, 0xbb, 0xbf];
const hasBom = (data: Uint8Array) => data.length >= 3 && BOM.every((b, i) => data[i] === b);

/** the page's text, undefined unless it is UTF-8 without NUL */
function textOf(data: Uint8Array): string | undefined {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(hasBom(data) ? data.subarray(3) : data);
    return text.includes("\u0000") ? undefined : text;
  } catch {
    return undefined;
  }
}

/** what is wrong with an upload as a page, undefined when it may be kept: UTF-8 text beginning with a tag */
export function checkHtmlPage(data: Uint8Array): HtmlPageProblem | undefined {
  if (data.length > HTML_PAGE_MAX_BYTES) return "too_large";
  const text = textOf(data);
  if (text === undefined || !text.trimStart().startsWith("<")) return "not_html";
  return undefined;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,6});/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });

const clip = (s: string) => [...s].slice(0, HTML_PAGE_TITLE_MAX).join("");

const TITLE_WINDOW = 64_000;

/** the text of the first <title …>…</title> in `head`, by plain forward searches (linear, no backtracking) */
function titleIn(head: string): string | undefined {
  const named = (at: number, name: string) => head.slice(at, at + name.length).toLowerCase() === name;
  for (let from = 0; ;) {
    const at = head.indexOf("<", from);
    if (at < 0) return undefined;
    from = at + 1;
    if (!named(at + 1, "title") || !/[\s>/]/.test(head[at + 6] ?? "")) continue;
    const open = head.indexOf(">", at);
    if (open < 0) return undefined;
    for (let end = open; ;) {
      end = head.indexOf("</", end + 1);
      if (end < 0) return undefined;
      if (named(end + 2, "title")) {
        const text = head.slice(open + 1, end);
        return text.includes("<") ? undefined : text;
      }
    }
  }
}

/** the page's name: the one asked for, else its <title>, else 互動頁 */
export function htmlPageTitle(data: Uint8Array, given?: string): string {
  const asked = given?.replace(/\s+/g, " ").trim();
  if (asked) return clip(asked);
  // only the start is looked at (a <title> sits in the head), decoded leniently (a character cut at the end is
  // fine), and searched without a backtracking regex: a crafted page must not hold the server (linear, bounded)
  const head = new TextDecoder("utf-8", { fatal: false }).decode(data.subarray(0, TITLE_WINDOW));
  const found = titleIn(head);
  const title = found ? decodeEntities(found).replace(/\s+/g, " ").trim() : "";
  return title ? clip(title) : DEFAULT_HTML_PAGE_TITLE;
}
