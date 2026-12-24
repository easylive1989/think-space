import {
  ARTICLE_CONTEXT, highlightColor, HIGHLIGHT_FIELD_MAX, QUOTE_MAX, type EbookFormat, type HighlightChange, type HighlightDoc, type HighlightInput,
  type HighlightLocator, type HighlightRecord, type HighlightSaveResult,
} from "@think/shared";
import { isEbookLocator } from "./ebook";
import { DomainError } from "./errors";

/**
 * A highlight (畫線): a quote, made while reading (with its place in a book or an article, which keeps it marked there)
 * or typed in by hand (from a paper book, say: a book or article and where in it, a source typed as text, or
 * nothing). Its cards in spaces are copies that all show it alike (domain/highlight-card). One made in a reader keeps
 * the book's words: only its colour changes; one typed in changes as it likes.
 */
export type Highlight = HighlightRecord;

/** as much of a quote as its card shows */
export const HIGHLIGHT_QUOTE_MAX = QUOTE_MAX;

/** what the rules need to know of a highlight's book or article: that it is there, and a book's format */
export type DocFacts = { kind: "book"; format: EbookFormat } | { kind: "article"; pdf?: boolean };
/** a live book or article, undefined when there is none of that kind with that id */
export type DocLookup = (doc: HighlightDoc) => DocFacts | undefined;

const cut = (s: string, max: number) => Array.from(s).slice(0, max).join("");
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

function quoteOf(quote: string): string {
  const q = cut(quote.trim(), HIGHLIGHT_QUOTE_MAX);
  if (!q.trim()) throw new DomainError("invalid_highlight");
  return q;
}

function checkDoc(doc: HighlightDoc, docOf: DocLookup): DocFacts {
  const facts = docOf(doc);
  if (!facts || facts.kind !== doc.kind) throw new DomainError("doc_not_found");
  return facts;
}

/** a place fits its book's format (pdf, epub), or is an article's (a page, in a PDF article) */
const locatorFits = (facts: DocFacts, locator: HighlightLocator) =>
  facts.kind === "article" ? locator.kind === (facts.pdf ? "pdf" : "article") : locator.kind === facts.format;

/** the parts a highlight is made of, checked: a typed source never with a doc, a place only in its own kind of doc */
function parts(
  o: { quote: string; doc?: HighlightDoc; locator?: HighlightLocator; where?: string; source?: string },
  docOf: DocLookup, checkDocs: boolean,
): Pick<Highlight, "quote" | "doc" | "locator" | "where" | "source"> {
  const quote = quoteOf(o.quote);
  const where = cut(oneLine(o.where ?? ""), HIGHLIGHT_FIELD_MAX);
  const source = cut(oneLine(o.source ?? ""), HIGHLIGHT_FIELD_MAX);
  if (o.doc && source) throw new DomainError("invalid_highlight");
  if (o.locator && !o.doc) throw new DomainError("invalid_highlight");
  if (o.doc && checkDocs) {
    const facts = checkDoc(o.doc, docOf);
    if (o.locator && !locatorFits(facts, o.locator)) throw new DomainError("locator_mismatch");
  }
  return {
    quote, where, ...(o.doc ? { doc: { kind: o.doc.kind, id: o.doc.id } } : {}), ...(o.locator ? { locator: o.locator } : {}),
    ...(source ? { source } : {}),
  };
}

/** a new highlight, at version 1. Throws DomainError "invalid_highlight", "doc_not_found" or "locator_mismatch". */
export function createHighlight(id: string, input: HighlightInput, docOf: DocLookup, now: number): Highlight {
  return { id, ...parts(input, docOf, true), color: highlightColor(input.color), version: 1, createdAt: now, updatedAt: now };
}

const sameDoc = (a: HighlightDoc | undefined, b: HighlightDoc | undefined) => a?.kind === b?.kind && a?.id === b?.id;

/**
 * A change based on version `base`: refused (with the highlight as it is) when it is not the current version. One
 * made in a reader takes a colour only: anything else different throws DomainError "highlight_locked". A change that
 * leaves it as it was keeps its version. Throws as createHighlight does for what does not hang together; a book or
 * article is checked only when it is a new one (the old one may have been deleted since).
 */
export function editHighlight(current: Highlight, change: HighlightChange, docOf: DocLookup, now: number): HighlightSaveResult {
  if (change.base !== current.version) return { ok: false, conflict: current };
  const color = change.color === undefined ? current.color : highlightColor(change.color);
  if (current.locator) {
    const differs = (change.quote !== undefined && cut(change.quote.trim(), HIGHLIGHT_QUOTE_MAX) !== current.quote)
      || (change.doc !== undefined && !sameDoc(change.doc ?? undefined, current.doc))
      || (change.where !== undefined && cut(oneLine(change.where), HIGHLIGHT_FIELD_MAX) !== current.where)
      || (change.source !== undefined && cut(oneLine(change.source ?? ""), HIGHLIGHT_FIELD_MAX) !== (current.source ?? ""));
    if (differs) throw new DomainError("highlight_locked");
    return color === current.color ? { ok: true, highlight: current }
      : { ok: true, highlight: { ...current, color, version: current.version + 1, updatedAt: now } };
  }
  const doc = change.doc === undefined ? current.doc : change.doc ?? undefined;
  const source = change.source === undefined ? current.source : change.source ?? undefined;
  const next = parts({ quote: change.quote ?? current.quote, doc, where: change.where ?? current.where, source }, docOf, false);
  if (next.doc && !sameDoc(next.doc, current.doc)) checkDoc(next.doc, docOf);
  const contentChanged = next.quote !== current.quote || !sameDoc(next.doc, current.doc) || next.where !== current.where
    || (next.source ?? "") !== (current.source ?? "");
  if (!contentChanged && color === current.color) return { ok: true, highlight: current };
  const { doc: _d, source: _s, ...kept } = current;
  return { ok: true, highlight: { ...kept, ...next, color, version: current.version + 1, updatedAt: now } };
}

/** what a highlight is found by in search: its words, its book's or article's name while that is there, where, its typed source */
export const highlightIndexText = (h: Pick<Highlight, "quote" | "where" | "source">, docTitle?: string): string =>
  [h.quote, docTitle, h.where, h.source].filter((part) => !!part).join("\n");

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** an article's text runs to megabytes at most */
const ARTICLE_START_MAX = 100_000_000;

/** a place as sent by a reader: a book's (isEbookLocator), or a spot in an article's text with a little of it around */
export function isHighlightLocator(x: unknown): x is HighlightLocator {
  if (isEbookLocator(x)) return true;
  if (!isObject(x) || x.kind !== "article" || Object.keys(x).length !== 4) return false;
  const context = (s: unknown) => typeof s === "string" && Array.from(s).length <= ARTICLE_CONTEXT;
  return Number.isInteger(x.start) && (x.start as number) >= 0 && (x.start as number) <= ARTICLE_START_MAX
    && context(x.prefix) && context(x.suffix);
}
