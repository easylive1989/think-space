/**
 * foliate-js has no types of its own: these are the parts this site uses, as they are in the pinned version (1.0.1).
 * Its API is not stable (its author says so), so a new version means reading these again, and running the e2e.
 */

declare module "foliate-js/vendor/zip.js" {
  export function configure(options: { useWebWorkers?: boolean }): void;
  export class BlobReader { constructor(blob: Blob); }
  export class TextWriter { private readonly writes: "text"; constructor(); }
  export class BlobWriter { private readonly writes: "blob"; constructor(type?: string); }
  export interface ZipEntry {
    filename: string;
    uncompressedSize: number;
    getData(writer: TextWriter): Promise<string>;
    getData(writer: BlobWriter): Promise<Blob>;
  }
  export class ZipReader {
    constructor(reader: BlobReader);
    getEntries(): Promise<ZipEntry[]>;
    close(): Promise<void>;
  }
}

declare module "foliate-js/epub.js" {
  /** how foliate-js reads the files in a book's zip */
  export interface EpubLoader {
    loadText(name: string): Promise<string> | null;
    loadBlob(name: string, type?: string): Promise<Blob> | null;
    getSize(name: string): number;
  }
  /** an entry of the book's own table of contents */
  export interface EpubTocItem { label?: string; href?: string; subitems?: EpubTocItem[] | null }
  /** one of the book's documents, in reading order */
  export interface EpubSection {
    id: string;
    cfi: string;
    size: number;
    linear?: string;
    createDocument(): Promise<Document>;
  }
  /** a title or name is text, or the same in several languages; authors are one or a list */
  export interface EpubMetadata {
    title?: string | Record<string, string> | null;
    author?: unknown;
    language?: string | string[];
  }
  export class EPUB {
    constructor(loader: EpubLoader);
    init(): Promise<EPUB>;
    metadata?: EpubMetadata;
    toc?: EpubTocItem[];
    sections: EpubSection[];
    /** fires "data" ({ data, type, name }) for each file before it is shown; what `data` is set to (a promise too) is used */
    transformTarget: EventTarget;
    /** the way its pages turn: rtl for a book set vertically (直排) or in a right-to-left script */
    dir?: string;
    rendition?: { layout?: string };
    getCover(): Promise<Blob | null>;
    destroy(): void;
  }
}

declare module "foliate-js/view.js" {
  import type { EPUB, EpubTocItem } from "foliate-js/epub.js";

  /** where the reader is now (the "relocate" event) */
  export interface RelocateDetail {
    /** how much of the book is behind it, 0 to 1 */
    fraction: number;
    /** the range shown, as a CFI */
    cfi: string;
    range: Range;
    tocItem?: EpubTocItem | null;
  }
  /** what a search yields as it goes: how far it is, then each chapter's matches; "done" at the end */
  export type SearchYield = { progress: number } | { label: string; subitems: { cfi: string; excerpt: unknown }[] } | "done";
  /** a mark on the book's text (a passage, a search's match), by its CFI */
  export interface Annotation { value: string }
  /** draws a mark's rects, as foliate-js's Overlayer does */
  export type DrawFunction = (rects: DOMRectList | DOMRect[], options?: Record<string, unknown>) => SVGElement;

  /** the paginator inside the view (custom element foliate-paginator) */
  export interface Renderer extends HTMLElement {
    setStyles(css: string | [string, string]): void;
    getContents(): { index: number; doc: Document }[];
    readonly page: number;
    readonly pages: number;
    /** px into the chapter from its first page, and the width of a page (its height when the pages go down) */
    readonly start: number;
    readonly size: number;
    /** where a swipe ends: turns to the page under the middle of the screen, carried on by the velocity (px/ms) */
    snap(vx: number, vy: number): void;
  }

  /** the custom element foliate-view, defined when this module loads */
  export class View extends HTMLElement {
    book: EPUB;
    renderer: Renderer;
    lastLocation: RelocateDetail | null;
    /** the book's language, as its search wants it */
    language: unknown;
    open(book: EPUB): Promise<void>;
    close(): void;
    init(opts: { lastLocation?: string | number | { fraction: number } | null; showTextStart?: boolean }): Promise<void>;
    goTo(target: string | number): Promise<{ index: number } | undefined>;
    goLeft(): Promise<void>;
    goRight(): Promise<void>;
    prev(): Promise<void>;
    next(): Promise<void>;
    getCFI(index: number, range: Range): string;
    getProgressOf(index: number, range: Range): { tocItem?: EpubTocItem | null };
    /** where a CFI is: its chapter, and its range in that chapter's document */
    resolveNavigation(target: string): { index: number; anchor?: (doc: Document) => Range | null } | undefined;
    search(opts: { query: string; matchCase?: boolean; matchDiacritics?: boolean; matchWholeWords?: boolean }): AsyncGenerator<SearchYield, void>;
    clearSearch(): void;
    addAnnotation(annotation: Annotation): Promise<unknown>;
    deleteAnnotation(annotation: Annotation): Promise<unknown>;
    deselect(): void;
  }
}

declare module "foliate-js/overlayer.js" {
  import type { DrawFunction } from "foliate-js/view.js";
  export class Overlayer {
    static highlight: DrawFunction;
    static outline: DrawFunction;
  }
}

declare module "foliate-js/epubcfi.js" {
  /** which of two CFIs comes first in the book: negative, 0 or positive */
  export function compare(a: string, b: string): number;
  /** a range's CFI as the place where it starts (or ends, toEnd) */
  export function collapse(cfi: string, toEnd?: boolean): string;
}

declare module "foliate-js/search.js" {
  /** finds a query in a section's document, as foliate-js's own search does (Intl.Collator: case and accents ignored) */
  export function searchMatcher(
    walker: unknown,
    opts: { defaultLocale?: unknown; matchCase?: boolean; matchDiacritics?: boolean; matchWholeWords?: boolean },
  ): (doc: Document, query: string) => Generator<{ range: Range }>;
}

declare module "foliate-js/text-walker.js" {
  export const textWalker: unknown;
}
