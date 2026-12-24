import { DOMParser, parseHTML } from "linkedom";
import type { FeedContent, FeedEntry } from "../../application/feed-reader";
import { TRANSCRIPT_TYPES, type EntryAudio, type EntryTranscript, type TranscriptType } from "../../domain/feed";


const SUMMARY_MAX = 300;

const local = (el: Element) => (el.localName ?? el.tagName).replace(/^.*:/, "").toLowerCase();
const kids = (el: Element, name: string) => [...el.children].filter((c) => local(c) === name);
const kid = (el: Element, name: string) => kids(el, name)[0];
const textOf = (el: Element | undefined) => el?.textContent?.trim() ?? "";
/** an Atom text construct as HTML: escaped HTML is its text, XHTML the markup inside its one div */
const htmlOf = (el: Element | undefined) => {
  if (!el) return "";
  const type = el.getAttribute("type") ?? "text";
  if (type === "text") return textOf(el).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
  if (type !== "xhtml") return textOf(el);
  const div = [...el.children].find((c) => local(c) === "div");
  return (div ?? el).innerHTML.trim();
};

const absolute = (value: string | null | undefined, base: string) => {
  if (!value?.trim()) return undefined;
  try {
    const u = new URL(value.trim(), base);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : undefined;
  } catch { return undefined; }
};

/** the words of a bit of HTML, on one line */
function plain(html: string): string {
  if (!/[<&]/.test(html)) return html.replace(/\s+/g, " ").trim();
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  for (const el of document.querySelectorAll("script, style")) el.remove();
  return (document.body.textContent ?? "").replace(/\s+/g, " ").trim();
}

const clip = (text: string, max = SUMMARY_MAX) => Array.from(text).slice(0, max).join("");
/** as long as an article's title may be */
const TITLE_MAX = 200;

const date = (value: string) => {
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : undefined;
};

/** an Atom link: rel alternate (or none), else the first that is not an enclosure */
function atomLink(el: Element, base: string) {
  const links = kids(el, "link");
  const best = links.find((l) => (l.getAttribute("rel") ?? "alternate") === "alternate")
    ?? links.find((l) => l.getAttribute("rel") !== "enclosure");
  return absolute(best?.getAttribute("href"), base);
}

const AUDIO_EXTENSIONS = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/i;

/** an episode's first audio enclosure (RSS <enclosure>, Atom <link rel="enclosure">): by its type, else its extension */
function audioOf(el: Element, atom: boolean, base: string): EntryAudio | undefined {
  const candidates = atom
    ? kids(el, "link").filter((l) => l.getAttribute("rel") === "enclosure").map((l) => ({ el: l, href: l.getAttribute("href") }))
    : kids(el, "enclosure").map((e) => ({ el: e, href: e.getAttribute("url") }));
  for (const c of candidates) {
    const url = absolute(c.href, base);
    if (!url) continue;
    const type = c.el.getAttribute("type")?.trim().toLowerCase() || undefined;
    if (type ? !type.startsWith("audio/") : !AUDIO_EXTENSIONS.test(new URL(url).pathname)) continue;
    const bytes = Number(c.el.getAttribute("length"));
    return { url, ...(type ? { type } : {}), ...(Number.isSafeInteger(bytes) && bytes > 0 ? { bytes } : {}) };
  }
  return undefined;
}

const IMAGE_EXTENSIONS = /\.(jpe?g|png|gif|webp|avif)$/i;
/** longer than any picture's address worth showing */
const IMAGE_URL_MAX = 2000;
const isImage = (type: string | null, url: string) => {
  const t = type?.trim().toLowerCase();
  return t ? t.startsWith("image/") : IMAGE_EXTENSIONS.test(new URL(url).pathname);
};
const imageUrl = (value: string | null | undefined, base: string) => {
  const url = absolute(value, base);
  return url && url.length <= IMAGE_URL_MAX ? url : undefined;
};

/** the first picture in a bit of HTML that is not a tracking pixel */
function firstImg(html: string, base: string): string | undefined {
  if (!/<img/i.test(html)) return undefined;
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  for (const img of document.querySelectorAll("img")) {
    const tiny = ["width", "height"].some((a) => { const n = Number(img.getAttribute(a)); return img.hasAttribute(a) && n > 0 && n <= 2; });
    if (tiny) continue;
    const url = imageUrl(img.getAttribute("src"), base);
    if (url) return url;
  }
  return undefined;
}

/**
 * an entry's picture: media:thumbnail, a media:content image (either also in a media:group), an image enclosure, an
 * episode's itunes:image, else the first picture in its text
 */
function imageOf(el: Element, atom: boolean, base: string, html: string[], link: string): string | undefined {
  const media = [el, ...kids(el, "group")];
  for (const m of media) {
    for (const t of kids(m, "thumbnail")) { const url = imageUrl(t.getAttribute("url"), base); if (url) return url; }
  }
  for (const m of media) {
    for (const c of kids(m, "content")) {
      const url = imageUrl(c.getAttribute("url"), base);
      if (url && (c.getAttribute("medium") === "image" || (!c.getAttribute("medium") && isImage(c.getAttribute("type"), url)))) return url;
    }
  }
  const enclosures = atom
    ? kids(el, "link").filter((l) => l.getAttribute("rel") === "enclosure").map((l) => ({ el: l, href: l.getAttribute("href") }))
    : kids(el, "enclosure").map((e) => ({ el: e, href: e.getAttribute("url") }));
  for (const c of enclosures) {
    const url = imageUrl(c.href, base);
    if (url && c.el.getAttribute("type")?.trim().toLowerCase().startsWith("image/")) return url;
  }
  for (const i of kids(el, "image")) { const url = imageUrl(i.getAttribute("href"), base); if (url) return url; }
  for (const h of html) { const url = h && firstImg(h, link); if (url) return url; }
  return undefined;
}

/** itunes:duration: seconds, or [h:]mm:ss */
function durationOf(el: Element): number | undefined {
  const value = textOf(kid(el, "duration"));
  const m = /^(?:(?:(\d+):)?(\d+):)?(\d+)(?:\.\d+)?$/.exec(value);
  if (!m) return undefined;
  const sec = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3]);
  return sec > 0 ? sec : undefined;
}

/** the best podcast:transcript that has times */
function transcriptOf(el: Element, base: string): EntryTranscript | undefined {
  let best: EntryTranscript | undefined;
  for (const t of kids(el, "transcript")) {
    const type = (t.getAttribute("type") ?? "").trim().toLowerCase() as TranscriptType;
    const rank = TRANSCRIPT_TYPES.indexOf(type);
    const url = absolute(t.getAttribute("url"), base);
    if (rank < 0 || !url) continue;
    if (!best || rank < TRANSCRIPT_TYPES.indexOf(best.type)) best = { url, type };
  }
  return best;
}

/** media:description, also in a media:group: a YouTube video's description, which its feed gives nowhere else */
function mediaDescription(el: Element): string {
  for (const m of [el, ...kids(el, "group")]) {
    const text = textOf(kid(m, "description"));
    if (text) return text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
  }
  return "";
}

function item(el: Element, atom: boolean, base: string): FeedEntry | undefined {
  const audio = audioOf(el, atom, base);
  // many podcast feeds give an episode no link: its audio stands for it
  const url = (atom ? atomLink(el, base) : absolute(textOf(kid(el, "link")) || el.getAttribute("rdf:about"), base)) ?? audio?.url;
  if (!url) return undefined;
  const guid = textOf(kid(el, atom ? "id" : "guid")) || url;
  const summaryHtml = (atom
    ? textOf(kid(el, "summary")) || htmlOf(kid(el, "content"))
    : textOf(kid(el, "description")) || textOf(kid(el, "encoded"))) || mediaDescription(el);
  // the full text, when the feed carries it: saved instead of the page when the page cannot be read. Only the
  // full-text fields: a description or summary is often a teaser, and an address is saved once
  // A podcast's description is the episode's notes in full, not a teaser
  const content = (atom ? htmlOf(kid(el, "content")) : textOf(kid(el, "encoded"))) || (audio ? summaryHtml : "");
  const durationSec = audio ? durationOf(el) : undefined;
  const transcript = audio ? transcriptOf(el, base) : undefined;
  const when = atom
    ? textOf(kid(el, "published")) || textOf(kid(el, "updated"))
    : textOf(kid(el, "pubdate")) || textOf(kid(el, "date"));
  const publishedAt = when ? date(when) : undefined;
  const image = imageOf(el, atom, base, [summaryHtml, content], url);
  return {
    guid, url, title: clip(plain(textOf(kid(el, "title"))) || url, TITLE_MAX), summary: clip(plain(summaryHtml)),
    ...(content ? { content } : {}), ...(publishedAt !== undefined ? { publishedAt } : {}),
    ...(audio ? { audio } : {}), ...(durationSec !== undefined ? { durationSec } : {}), ...(transcript ? { transcript } : {}),
    ...(image ? { image } : {}),
  };
}

function parseXml(xml: string): Document | undefined {
  try {
    return new DOMParser().parseFromString(xml, "text/xml") as unknown as Document;
  } catch { return undefined; }
}

/** RSS 2.0, RSS 1.0 (RDF) or Atom; undefined for anything else */
export function parseFeed(xml: string, url: string): FeedContent | undefined {
  const root = parseXml(xml)?.documentElement;
  if (!root) return undefined;
  const kind = local(root);
  if (kind !== "rss" && kind !== "feed" && kind !== "rdf") return undefined;
  const atom = kind === "feed";
  const channel = atom ? root : kid(root, "channel");
  const entries = atom ? kids(root, "entry") : kind === "rdf" ? kids(root, "item") : channel ? kids(channel, "item") : [];
  const siteUrl = channel ? (atom ? atomLink(channel, url) : absolute(textOf(kid(channel, "link")), url)) : undefined;
  const seen = new Set<string>();
  const items = entries.map((e) => item(e, atom, url)).filter((i): i is FeedEntry => {
    if (!i || seen.has(i.guid)) return false;
    seen.add(i.guid);
    return true;
  });
  return {
    title: clip(plain(textOf(channel && kid(channel, "title"))) || new URL(url).hostname, TITLE_MAX),
    ...(siteUrl ? { siteUrl } : {}),
    items,
  };
}

const FEED_TYPES = ["application/rss+xml", "application/atom+xml", "application/rdf+xml"];

/** the feeds a web page announces with <link rel="alternate" type="…">, as absolute addresses */
export function findFeedLinks(html: string, url: string): string[] {
  const { document } = parseHTML(html);
  const found: string[] = [];
  for (const link of document.querySelectorAll("link[rel~=alternate][href]")) {
    const type = (link.getAttribute("type") ?? "").toLowerCase();
    if (!FEED_TYPES.includes(type)) continue;
    const href = absolute(link.getAttribute("href"), url);
    if (href && !found.includes(href)) found.push(href);
  }
  return found;
}

/** every subscription in an OPML file, folders flattened, each address once */
export function parseOpml(xml: string): { url: string; title: string }[] {
  const doc = parseXml(xml);
  if (!doc?.documentElement || local(doc.documentElement) !== "opml") return [];
  const out: { url: string; title: string }[] = [];
  for (const outline of doc.querySelectorAll("outline")) {
    const url = absolute(outline.getAttribute("xmlUrl"), "https://invalid.example/");
    if (!url || out.some((o) => o.url === url)) continue;
    out.push({ url, title: (outline.getAttribute("title") || outline.getAttribute("text") || "").trim() });
  }
  return out;
}
