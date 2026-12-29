/**
 * A book's documents are shown in same-origin iframes whose sandbox has to allow scripts, so what keeps a book's
 * script from acting as the owner is the site's CSP, which the iframes inherit. This is the second lock: before a
 * document is built at all, its scripts, event handlers, script urls, refreshes and bases are taken out, so a hole
 * in the CSP (a browser bug, a future change) does not become a book running as the owner.
 */

/** plain XML too: an element of the XHTML namespace in it runs like one of a chapter */
const DOCUMENT_TYPES = ["application/xhtml+xml", "text/html", "image/svg+xml", "application/xml", "text/xml"] as const;
export type EbookDocumentType = (typeof DOCUMENT_TYPES)[number];

const isEbookDocumentType = (type: unknown): type is EbookDocumentType =>
  (DOCUMENT_TYPES as readonly unknown[]).includes(type);

/** a url whose scheme runs code; browsers ignore whitespace and control characters before and inside the scheme */
const runsCode = (value: string) => /^(?:javascript|vbscript):/i.test(value.replace(/[\u0000- ]/g, ""));

/**
 * The document as markup again, without anything that could run: an (X)HTML or SVG document, as foliate-js serves it.
 * One that is not well-formed XML is read as HTML and comes back as such (foliate-js already does this for an XHTML
 * chapter that is not well-formed, so this is only for safety).
 */
export function sanitizeEbookDocument(markup: string, type: EbookDocumentType): { markup: string; type: EbookDocumentType } {
  const parser = new DOMParser();
  let doc = parser.parseFromString(markup, type);
  if (type !== "text/html" && doc.querySelector("parsererror")) {
    type = "text/html";
    doc = parser.parseFromString(markup, type);
  }
  removeActiveContent(doc);
  return { markup: new XMLSerializer().serializeToString(doc), type };
}

/** SVG animation elements, which set other elements' attributes as the document is shown */
const ANIMATES = new Set(["animate", "set", "animatemotion", "animatetransform"]);
const mentionsCode = (value: string) => /(?:javascript|vbscript):/i.test(value.replace(/[\u0000-\u0020]/g, ""));

/**
 * DOMPurify (which the cards use) was considered and not used here: it would also take out what a book needs
 * (its stylesheet links, blob: addresses, epub: and xml: attributes), and books are too varied for its allow lists.
 */
function removeActiveContent(doc: Document): void {
  // in any namespace: an SVG inside a chapter has its own script element
  for (const el of Array.from(doc.getElementsByTagNameNS("*", "script"))) el.remove();
  for (const el of Array.from(doc.getElementsByTagNameNS("*", "base"))) el.remove();
  for (const el of Array.from(doc.getElementsByTagNameNS("*", "meta"))) {
    if (/^\s*refresh\s*$/i.test(el.getAttribute("http-equiv") ?? "")) el.remove();
  }
  for (const el of Array.from(doc.getElementsByTagNameNS("*", "*"))) {
    if (ANIMATES.has(el.localName.toLowerCase()) && animatesIntoCode(el)) {
      el.remove();
      continue;
    }
    for (const attr of Array.from(el.attributes)) {
      const name = attr.localName.toLowerCase();
      if (name.startsWith("on") || name === "srcdoc" || runsCode(attr.value)) el.removeAttributeNode(attr);
    }
  }
}

/** an animation that would give an element a handler or a script url, which the attribute scan above cannot see */
function animatesIntoCode(el: Element): boolean {
  const target = (el.getAttribute("attributeName") ?? "").toLowerCase();
  if (target.startsWith("on") || target.endsWith("href") || target === "src" || target === "srcdoc") return true;
  return Array.from(el.attributes).some((a) => mentionsCode(a.value));
}

/**
 * Cleans every document foliate-js is about to show. It hands each file through its transformTarget before making
 * the blob: URL the iframe loads, and waits for whatever `data` is set to.
 */
export function guardEbookDocuments(book: { transformTarget: EventTarget }): void {
  book.transformTarget.addEventListener("data", (event) => {
    const detail = (event as CustomEvent<{ data: unknown; type: unknown }>).detail;
    const type = detail.type;
    if (!isEbookDocumentType(type)) return;
    const cleaned = Promise.resolve(detail.data)
      .then((data) => (typeof data === "string" ? sanitizeEbookDocument(data, type) : { markup: data, type }));
    // foliate-js awaits data first and gives up on its failure, so the type must not fail too (an unhandled rejection)
    detail.data = cleaned.then((c) => c.markup);
    detail.type = cleaned.then((c) => c.type, () => type);
  });
}
