import {
  ARTICLE_CONTEXT, cleanEpubQuote, cleanPdfQuote, markdownAsText, type HighlightColor, type HighlightDoc, type HighlightInput,
} from "@think/shared";
import { findAll, findQuote, flatten, readParts, type BookText } from "../domain/book-text";
import type { Ebook } from "../domain/ebook";
import { DomainError } from "../domain/errors";
import type { EbookRepository } from "../domain/repositories";
import type { BookTexts } from "./book-texts";

/** a highlight to make of words in a book or an article, found there as they are written (the CLI, the connector) */
interface QuoteToMark {
  quote: string;
  color?: HighlightColor;
  doc: HighlightDoc;
  /** where the words are more than once: the page (PDF) or chapter (EPUB) to take them from */
  near?: number;
}

/**
 * Reading books for the CLI and the Claude connector, and finding words in them and in articles to highlight
 * (docs/superpowers/specs/2026-12-05-books-highlights-cli-mcp-design.md). The owner's alone.
 */
export interface BookReading {
  /**
   * an e-book's words: throws DomainError "doc_not_found" (no such e-book) or "no_book_file" (its file is not there),
   * BookTextError when they cannot be read
   */
  text(ebookId: string): Promise<{ book: Ebook; text: BookText }>;
  /**
   * the highlight of words as found in a book or an article, with the place the reader would have given it, so it is
   * drawn there. Throws DomainError "doc_not_found", "no_book_file", "article_in_inbox", "html_article",
   * "quote_not_found", "quote_spans_chapters"; BookTextError
   */
  locate(mark: QuoteToMark): Promise<HighlightInput>;
}

/** an article to highlight: its markdown; "inbox" when it is in the 收件匣 (it is highlighted once kept) */
export type ArticleToMark = { body: string; format?: "html" } | "inbox" | undefined;

export function createBookReading(deps: { ebooks: EbookRepository; texts: BookTexts; article: (id: string) => ArticleToMark }): BookReading {
  const { ebooks, texts } = deps;

  const text = async (ebookId: string) => {
    const book = ebooks.get(ebookId);
    if (!book) throw new DomainError("doc_not_found");
    const read = await texts.text(book);
    if (!read) throw new DomainError("no_book_file");
    return { book, text: read };
  };

  return {
    text,

    async locate({ quote, color, doc, near }) {
      const base = { color, doc: { kind: doc.kind, id: doc.id } };
      if (doc.kind === "article") {
        const article = deps.article(doc.id);
        if (!article) throw new DomainError("doc_not_found");
        if (article === "inbox") throw new DomainError("article_in_inbox");
        if (article.format === "html") throw new DomainError("html_article");
        const words = markdownAsText(article.body);
        const found = findQuote([words], quote);
        if (!found) throw new DomainError("quote_not_found");
        const { flat } = flatten([words]);
        return {
          ...base, quote: found.raw.trim(), where: "",
          locator: {
            kind: "article", start: found.start,
            prefix: flat.slice(Math.max(0, found.start - ARTICLE_CONTEXT), found.start), suffix: flat.slice(found.end, found.end + ARTICLE_CONTEXT),
          },
        };
      }
      const { book, text: read } = await text(doc.id);
      const sections = read.sections.map((s) => s.text);
      const found = findQuote(sections, quote, near === undefined ? undefined : near - 1);
      if (!found) throw new DomainError("quote_not_found");
      if (book.format === "pdf") {
        const pageLength = sections[found.part]!.replace(/\s+/g, "").length || 1;
        const offset = Math.min(0.999, Math.round((found.partStart / pageLength) * 10_000) / 10_000);
        return { ...base, quote: cleanPdfQuote(found.raw), where: `p.${found.part + 1}`, locator: { kind: "pdf", page: found.part + 1, offset } };
      }
      // an EPUB's CFI is a range inside one chapter's document
      if (found.endPart !== found.part) throw new DomainError("quote_spans_chapters");
      const cfi = await texts.epubCfi(book, found.part, found.partStart, found.partEnd);
      if (!cfi) throw new DomainError("quote_not_found");
      return { ...base, quote: cleanEpubQuote(found.raw), where: read.sections[found.part]!.title ?? "", locator: { kind: "epub", cfi } };
    },
  };
}

/** a read of a book as the CLI and the connector get it */
export interface BookReadView {
  book: { id: string; title: string; author?: string; format: Ebook["format"] };
  /** what its parts are: pages (PDF) or chapters (EPUB) */
  unit: "page" | "chapter";
  total: number;
  toc: BookText["toc"];
}

const viewOf = (book: Ebook, text: BookText): BookReadView => ({
  book: { id: book.id, title: book.title, ...(book.author ? { author: book.author } : {}), format: book.format },
  unit: book.format === "pdf" ? "page" : "chapter", total: text.sections.length, toc: text.toc,
});

/** parts of a book from part `from` (1-based) and `at` characters into it, up to `max` characters (domain/book-text readParts) */
export function readBook(book: Ebook, text: BookText, opts: { from?: number; at?: number; max: number }) {
  return { ...viewOf(book, text), ...readParts(text, opts.from ?? 1, opts.at ?? 0, opts.max) };
}

/** the places of words in a book, at most `max` */
export function findInBook(book: Ebook, text: BookText, query: string, max: number) {
  return {
    ...viewOf(book, text), query,
    matches: findAll(text.sections.map((s) => s.text), query, max).map((m) => ({
      at: m.part + 1, ...(text.sections[m.part]!.title ? { title: text.sections[m.part]!.title } : {}), snippet: m.snippet,
    })),
  };
}
