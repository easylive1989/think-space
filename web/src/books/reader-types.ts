import type { EbookLocator, EbookRecord, HighlightRecord } from "@think/shared";
import type { EpubLook } from "./epub-look";

/** an entry of a book's table of contents; `target` is the format reader's own (a PDF destination, an EPUB href) */
export interface TocItem { label: string; target: unknown; children: TocItem[] }

/** where the reader is: the place to keep (progress), and what the bar shows */
interface ReaderLocation {
  locator: EbookLocator;
  /** how much of the book is behind it, 0 to 1 */
  fraction: number;
  /** a PDF's page in view, of how many */
  page?: number;
  pages?: number;
  /** an EPUB's chapter, as its table of contents names it */
  chapter?: string;
  /** an EPUB's page, as the bar shows it: the page of its chapter ("本章 3／12") */
  pageLabel?: string;
  /** the book was opened at a passage (a quote card's mention), and this place still shows it (its page) */
  atHighlight?: boolean;
}

/** a search in the book: which match is shown, of how many (total 0 when nothing matched); searching while it looks */
export interface FindResult { current: number; total: number; searching: boolean }

/**
 * Text selected in the book, and where it is (a passage made from it opens the book there): the place, how people
 * say it ("p.12", a chapter), and where on the screen to offer sending it (under the selection, in the window)
 */
export interface ReaderSelection { quote: string; locator: EbookLocator; where: string; button: { top: number; left: number } }

/** what the shell asks of a format's reader */
export interface ReaderControl {
  goTo(item: TocItem): void;
  /** a new query starts from the place in view; again: the next (or previous) match of the same query */
  find(query: string, opts: { again: boolean; previous: boolean }): void;
  closeFind(): void;
  /** PDF: a page by its number */
  goToPage?(page: number): void;
  /** PDF: a step bigger or smaller */
  zoom?(steps: 1 | -1): void;
  /** PDF: moves what is shown by this many pixels (the bar above it came or went, and the page should not jump) */
  scrollBy?(dy: number): void;
  /** goes to a highlight drawn in the book, and shows which it is */
  show?(highlight: HighlightRecord): void;
  /** the selection goes (its words were highlighted) */
  unselect?(): void;
}

/** what a format's reader tells the shell */
export interface ReaderEvents {
  onReady(info: { toc: TocItem[]; pages?: number }): void;
  onLocation(location: ReaderLocation): void;
  onFind(result: FindResult): void;
  /** PDF: the zoom, in percent */
  onScale?(percent: number): void;
  /** text was selected (or the selection went away, or moved off the screen) */
  onSelect(selection: ReaderSelection | null): void;
  /** a tap in the middle of the page, not on a link or a selection: a phone shows or hides the bar */
  onTap(): void;
  /** a highlight drawn in the book was tapped: where under it to offer what can be done with it */
  onHighlight?(id: string, at: { top: number; left: number }): void;
  onFailed(): void;
}

export interface FormatReaderProps {
  book: EbookRecord;
  /** a highlight to show (a highlight card's mention opened the book here); else the book opens where it was left */
  mark?: { id: string; locator: EbookLocator; quote: string };
  /** a page (PDF) or chapter (EPUB, its place in the spine) to open at, 1-based: a citation of 問 AI opened the book there */
  part?: number;
  /** the book's highlights made in it, drawn where they are */
  highlights: readonly HighlightRecord[];
  /** a phone's screen: a PDF fits its width, edge to edge; an EPUB shows one page, turned by a tap at its side */
  phone: boolean;
  /** EPUB: the size of its text and the colours of its pages (this device's choice) */
  look?: EpubLook;
  control: { current: ReaderControl | null };
  events: ReaderEvents;
}
