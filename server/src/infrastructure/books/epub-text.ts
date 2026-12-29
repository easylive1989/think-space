import { tooManyTags } from "../web/element-count";
import { DOMParser } from "linkedom";
import { fromElements, fromRange, joinIndir } from "foliate-js/epubcfi.js";
import type { BookSection, BookText } from "../../domain/book-text";
import { readZip, ZipError } from "./zip-read";

/**
 * An EPUB's words, read in a worker thread (parse-worker.ts) the way the reader shows them: each spine item (chapter)
 * parsed as the reader parses it (XHTML as XML), with what epub-sanitize.ts takes out taken out, so a place found in
 * its text is the same node and offset in the reader, and its EPUB CFI (foliate-js's own epubcfi.js) is the reader's.
 */

export class BookUnreadable extends Error {
  constructor(public code: "book_unreadable" | "no_text") {
    super(code);
  }
}

/** the elements a chapter's text is broken into lines at */
const BLOCKS = new Set([
  "address", "article", "aside", "blockquote", "br", "dd", "div", "dl", "dt", "figcaption", "figure", "footer", "h1", "h2", "h3",
  "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "table", "td", "th", "tr", "ul",
]);
/** what shows no words */
const SKIPPED = new Set(["head", "script", "style", "template", "noscript", "title"]);

type Doc = ReturnType<DOMParser["parseFromString"]>;
// linkedom's nodes, as far as this file needs them
interface Node { nodeType: number; localName?: string; childNodes: ArrayLike<Node>; nodeValue: string | null; parentNode: Node | null }

function parse(markup: string, type: "text/xml" | "text/html"): Doc {
  if (tooManyTags(markup)) throw new BookUnreadable("book_unreadable");
  return new DOMParser().parseFromString(markup, type) as unknown as Doc;
}
const parseXml = (markup: string) => parse(markup, "text/xml");

/** where a path inside the zip points, from the file it is written in */
function resolve(base: string, href: string): string {
  const written = href.split("#")[0]!.split("?")[0]!;
  let path = written;
  // a name with a bare % in it is no escape: it is the name as written
  try { path = decodeURIComponent(written); } catch { /* as written */ }
  const parts = (path.startsWith("/") ? [] : base.split("/").slice(0, -1));
  for (const p of path.split("/")) {
    if (p === "..") parts.pop();
    else if (p !== "." && p !== "") parts.push(p);
  }
  return parts.join("/");
}

/** every element under root (linkedom's getElementsByTagName("*") finds none in XML), by its name without a prefix */
const allOf = (root: unknown) => Array.from((root as { querySelectorAll(s: string): ArrayLike<Element> }).querySelectorAll("*"));
const byLocal = (root: unknown, name: string) =>
  allOf(root).filter((e) => (e.localName ?? "").toLowerCase().replace(/^.*:/, "") === name);

interface Opened {
  zip: ReturnType<typeof readZip>;
  opf: Doc;
  /** the spine's itemref elements, in order */
  itemrefs: Element[];
  /** each spine item's path in the zip and media type */
  spine: { path: string; type: string }[];
  /** the table of contents: titles and where they point (paths in the zip) */
  toc: { title: string; path: string }[];
}

function text(buf: Buffer | undefined): string {
  if (!buf) throw new BookUnreadable("book_unreadable");
  return buf.toString("utf8");
}

function openEpub(data: Uint8Array): Opened {
  let zip: ReturnType<typeof readZip>;
  try {
    zip = readZip(data);
  } catch (err) {
    if (err instanceof ZipError) throw new BookUnreadable("book_unreadable");
    throw err;
  }
  const container = parseXml(text(zip.read("META-INF/container.xml")));
  const rootfile = byLocal(container, "rootfile")[0]?.getAttribute("full-path");
  if (!rootfile) throw new BookUnreadable("book_unreadable");
  const opf = parseXml(text(zip.read(rootfile)));
  const items = new Map(byLocal(opf, "item").map((e) => [e.getAttribute("id") ?? "", {
    path: resolve(rootfile, e.getAttribute("href") ?? ""), type: e.getAttribute("media-type") ?? "", props: e.getAttribute("properties") ?? "",
  }]));
  const spineEl = byLocal(opf, "spine")[0];
  const itemrefs = spineEl ? byLocal(spineEl as unknown as Doc, "itemref") : [];
  const spine = itemrefs.map((r) => items.get(r.getAttribute("idref") ?? "") ?? { path: "", type: "" });

  // EPUB 3's nav document, else EPUB 2's NCX
  const toc: { title: string; path: string }[] = [];
  const nav = [...items.values()].find((i) => i.props.split(/\s+/).includes("nav"));
  const navFile = nav && zip.read(nav.path);
  if (nav && navFile) {
    const doc = parseXml(navFile.toString("utf8"));
    const tocNav = byLocal(doc, "nav").find((n) => (n.getAttribute("epub:type") ?? "").split(/\s+/).includes("toc")) ?? byLocal(doc, "nav")[0];
    for (const a of tocNav ? byLocal(tocNav as unknown as Doc, "a") : []) {
      const href = a.getAttribute("href");
      const title = (a.textContent ?? "").replace(/\s+/g, " ").trim();
      if (href && title) toc.push({ title, path: resolve(nav.path, href) });
    }
  } else {
    const ncx = spineEl?.getAttribute("toc");
    const ncxItem = ncx ? items.get(ncx) : [...items.values()].find((i) => i.type === "application/x-dtbncx+xml");
    const ncxFile = ncxItem && zip.read(ncxItem.path);
    if (ncxItem && ncxFile) {
      const doc = parseXml(ncxFile.toString("utf8"));
      for (const point of byLocal(doc, "navpoint")) {
        const label = byLocal(point as unknown as Doc, "text")[0]?.textContent?.replace(/\s+/g, " ").trim();
        const src = byLocal(point as unknown as Doc, "content")[0]?.getAttribute("src");
        if (label && src) toc.push({ title: label, path: resolve(ncxItem.path, src) });
      }
    }
  }
  return { zip, opf, itemrefs, spine, toc };
}

/** a chapter's document as the reader has it: parsed as its type says, with epub-sanitize.ts's removals done */
function chapterDoc(opened: Opened, index: number): Doc | undefined {
  const item = opened.spine[index];
  if (!item?.path) return undefined;
  const file = opened.zip.read(item.path);
  if (!file) return undefined;
  const markup = file.toString("utf8");
  const type = item.type === "text/html" ? "text/html" : "text/xml";
  const doc = parse(markup, type);
  for (const el of allOf(doc)) {
    const name = el.localName?.toLowerCase();
    if (name === "script" || name === "base" || (name === "meta" && /^\s*refresh\s*$/i.test(el.getAttribute("http-equiv") ?? ""))) el.remove();
  }
  return doc;
}

/** elements inside each other, past which a chapter is no longer read (thousands would overflow the stack) */
const MAX_DEPTH = 500;

/** a chapter's words: its text (lines at blocks), and for each character that is not a space, its text node and offset */
function chapterWords(doc: Doc): { text: string; nodes: Node[]; nodeOf: number[]; offsetOf: number[] } {
  const root = (byLocal(doc, "body")[0] ?? (doc as unknown as { documentElement: Node }).documentElement) as unknown as Node;
  let out = "";
  const nodes: Node[] = [];
  const nodeOf: number[] = [];
  const offsetOf: number[] = [];
  const walk = (node: Node, depth: number) => {
    if (depth > MAX_DEPTH) return;
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3 || child.nodeType === 4) {
        const data = child.nodeValue ?? "";
        const at = nodes.length;
        let kept = false;
        for (let i = 0; i < data.length; i++) {
          if (/\s/.test(data[i]!)) continue;
          nodeOf.push(at);
          offsetOf.push(i);
          kept = true;
        }
        if (kept) nodes.push(child);
        out += data;
      } else if (child.nodeType === 1) {
        const name = child.localName?.toLowerCase() ?? "";
        if (SKIPPED.has(name)) continue;
        const block = BLOCKS.has(name);
        if (block) out += "\n";
        walk(child, depth + 1);
        if (block) out += "\n";
      }
    }
  };
  walk(root, 0);
  const text = out.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
  return { text, nodes, nodeOf, offsetOf };
}

/** an EPUB's chapters and table of contents. Throws BookUnreadable */
export function epubText(data: Uint8Array): BookText {
  const opened = openEpub(data);
  const sections: BookSection[] = opened.spine.map((_, i) => {
    const doc = chapterDoc(opened, i);
    const { text } = doc ? chapterWords(doc) : { text: "" };
    return { text };
  });
  const toc: BookText["toc"] = [];
  for (const entry of opened.toc) {
    const at = opened.spine.findIndex((s) => s.path === entry.path);
    if (at >= 0) toc.push({ title: entry.title, at: at + 1 });
  }
  // a chapter is named by the first entry of the table of contents that points into it
  for (const entry of [...toc].reverse()) sections[entry.at - 1]!.title = entry.title;
  if (!sections.some((s) => s.text.trim())) throw new BookUnreadable("no_text");
  return { format: "epub", sections, toc };
}

/**
 * The EPUB CFI of words in chapter `chapter` (0-based), from its `start`-th to before its `end`-th character that is
 * not a space: as the reader makes one of a selection. Undefined when the chapter has no such characters.
 */
export function epubCfi(data: Uint8Array, chapter: number, start: number, end: number): string | undefined {
  const opened = openEpub(data);
  const doc = chapterDoc(opened, chapter);
  const itemref = opened.itemrefs[chapter];
  if (!doc || !itemref) return undefined;
  const { nodes, nodeOf, offsetOf } = chapterWords(doc);
  if (start < 0 || end <= start || end > nodeOf.length) return undefined;
  const last = end - 1;
  const range = {
    startContainer: nodes[nodeOf[start]!], startOffset: offsetOf[start]!,
    endContainer: nodes[nodeOf[last]!], endOffset: offsetOf[last]! + 1, collapsed: false,
  };
  const base = fromElements([itemref])[0];
  return joinIndir(base, fromRange(range));
}
