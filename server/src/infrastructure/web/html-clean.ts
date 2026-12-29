import { DOMParser } from "linkedom";
import type { CleanHtml } from "../../domain/article";

/** text and layout: kept, with what they hold */
const ELEMENTS = new Set([
  "a", "abbr", "address", "article", "aside", "b", "bdi", "bdo", "blockquote", "br", "caption", "cite", "code", "col",
  "colgroup", "data", "dd", "del", "details", "dfn", "div", "dl", "dt", "em", "figcaption", "figure", "footer", "h1", "h2",
  "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "i", "img", "ins", "kbd", "li", "main", "mark", "nav", "ol", "p",
  "pre", "q", "rp", "rt", "ruby", "s", "samp", "section", "small", "span", "strong", "sub", "summary", "sup", "table",
  "tbody", "td", "tfoot", "th", "thead", "time", "tr", "u", "ul", "var", "wbr",
]);
/** elements with no closing tag */
const VOID = new Set(["br", "col", "hr", "img", "wbr"]);
/**
 * anything that runs, embeds, sends or loads: gone with all it holds (a style sheet is taken apart on its own). Any
 * other element not known is left out but what it holds is kept (a <center>, a <font>)
 */
const DROPPED = new Set([
  "script", "style", "title", "iframe", "frame", "frameset", "object", "embed", "applet", "param", "form", "input",
  "button", "select", "option", "optgroup", "textarea", "datalist", "output", "fieldset", "legend", "label", "link",
  "meta", "base", "svg", "math", "template", "noscript", "audio", "video", "source", "track", "canvas", "map", "area",
  "portal", "dialog", "slot", "picture", "head", "xmp", "plaintext", "noembed", "noframes",
]);
/** attributes kept on any element */
const ATTRIBUTES = new Set(["class", "id", "style", "title", "lang", "dir", "role"]);
/** and on some */
const OWN_ATTRIBUTES: Record<string, Set<string>> = {
  a: new Set(["href"]),
  img: new Set(["src", "alt", "width", "height"]),
  td: new Set(["colspan", "rowspan", "headers", "align", "valign", "width"]),
  th: new Set(["colspan", "rowspan", "headers", "scope", "align", "valign", "width"]),
  col: new Set(["span", "width"]),
  colgroup: new Set(["span", "width"]),
  table: new Set(["width", "align"]),
  ol: new Set(["start", "reversed", "type"]),
  li: new Set(["value"]),
  time: new Set(["datetime"]),
  data: new Set(["value"]),
  details: new Set(["open"]),
  del: new Set(["datetime"]),
  ins: new Set(["datetime"]),
};
/** deeper than this is not a page anyone wrote: left out (and cannot exhaust the stack) */
const MAX_DEPTH = 200;

/**
 * CSS that may reach outside the page or run something: an import, old IE's expressions and behaviours, a script
 * address, and any backslash (an escape can spell any of these without its letters)
 */
const RISKY_CSS = /@import|expression\s*\(|javascript:|vbscript:|-moz-binding|behavior\s*:|\\|<\/style/i;
/** a font loaded from elsewhere: the page's fonts are the reader's own */
const FONT_FACE = /@font-face\s*\{[^}]*\}/gi;
/** looked at as it is kept: a font taken out leaves a space, so what was around it does not join into something else */
function cleanCss(css: string): string {
  const kept = css.replace(FONT_FACE, " ");
  return RISKY_CSS.test(kept) ? "" : kept;
}

const LINK = /^(?:https?:\/\/|mailto:)/i;
const PICTURE = /^(?:https?:\/\/|\/api\/files\/|data:image\/(?:png|jpe?g|gif|webp|avif|svg\+xml)[;,])/i;

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ESCAPES[c]!);

function attributes(el: Element, name: string): string {
  const own = OWN_ATTRIBUTES[name];
  let out = "";
  for (const { name: attr, value } of Array.from(el.attributes)) {
    const key = attr.toLowerCase();
    if (!ATTRIBUTES.has(key) && !own?.has(key)) continue;
    const v = value.trim();
    if (key === "style") {
      const css = cleanCss(v);
      if (css) out += ` style="${escape(css)}"`;
      continue;
    }
    if (key === "href") {
      if (!LINK.test(v)) continue;
      out += ` href="${escape(v)}"`;
      continue;
    }
    if (key === "src") {
      if (!PICTURE.test(v)) continue;
      out += ` src="${escape(v)}"`;
      continue;
    }
    out += ` ${key}="${escape(value)}"`;
  }
  if (name === "a" && out.includes(" href=")) out += ' target="_blank" rel="noopener noreferrer"';
  if (name === "img") out += ' loading="lazy" referrerpolicy="no-referrer"';
  return out;
}

function write(node: Node, depth: number, found: { styles: string[]; title?: string; h1?: string }): string {
  if (node.nodeType === 3) return escape(node.textContent ?? "");
  if (node.nodeType !== 1 || depth > MAX_DEPTH) return "";
  const el = node as Element;
  const name = (el.localName ?? el.tagName).toLowerCase();
  if (name === "style") {
    const css = cleanCss(el.textContent ?? "");
    if (css.trim()) found.styles.push(css);
    return "";
  }
  if (name === "title") {
    found.title ??= (el.textContent ?? "").trim() || undefined;
    return "";
  }
  if (DROPPED.has(name)) return "";
  if (name === "h1") found.h1 ??= (el.textContent ?? "").replace(/\s+/g, " ").trim() || undefined;
  const inner = Array.from(el.childNodes).map((c) => write(c, depth + 1, found)).join("");
  if (!ELEMENTS.has(name)) return inner;
  if (name === "img" && !/ src="/.test(attributes(el, name))) return "";
  const open = `<${name}${attributes(el, name)}>`;
  return VOID.has(name) ? open : `${open}${inner}</${name}>`;
}

/**
 * An HTML page as it is kept: its style sheets, then what its body shows, rebuilt from what is known to be text and
 * layout. Scripts, handlers, frames, forms, embedded things, fonts and style sheets from elsewhere, and addresses
 * that are not pages, mail or pictures are left out; links open in a new tab. The page's title (its <title>, else
 * its first <h1>) is told beside it. Runs in the parse worker: a big page takes a while to take apart.
 */
export function cleanHtml(raw: string): CleanHtml {
  // linkedom reads a page only from <html><body>; what is in the head is found anywhere
  const page = `<html><body>${raw.replace(/<!doctype[^>]*>|<\/?(?:html|head|body)\b[^>]*>/gi, "")}</body></html>`;
  const doc = new DOMParser().parseFromString(page, "text/html");
  const found: { styles: string[]; title?: string; h1?: string } = { styles: [] };
  const body = doc.body ? Array.from(doc.body.childNodes).map((c) => write(c as Node, 0, found)).join("") : "";
  const sheets = found.styles.map((css) => `<style>${css}</style>`).join("");
  const title = found.title ?? found.h1;
  return { html: `${sheets}${body}`, ...(title ? { title } : {}) };
}
