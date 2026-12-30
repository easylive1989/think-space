import type { ArticleBrief } from "./brief";
import type { BriefSections } from "./brief-sections";
import type { CardPlacement } from "./links";

/**
 * quote: a highlight's card (its id is the card's card_id; HighlightRecord). board: a 白板卡, another space as a card
 * (customData.space). page: a 互動頁卡, an uploaded HTML page as a card (customData.page, 2026-11-21). markdown: a text card, gone since
 * 2026-11-01; only read from old data, which the server turns into sticky notes as it opens its database. Temporary, like that turning (docs/backlog.md).
 * node: a node of a diagram board (a mind map's, 2026-11-26): its data is that diagram's own (data.type), not Excalidraw's.
 */
export const ELEMENT_KINDS = ["sticky", "markdown", "image", "frame", "shape", "embed", "quote", "board", "page", "reading", "node", "link", "chart"] as const;
export type ElementKind = (typeof ELEMENT_KINDS)[number];
/** the kinds a canvas, the CLI or the API may write */
export const WRITABLE_ELEMENT_KINDS = ["sticky", "image", "frame", "shape", "embed", "quote", "board", "page", "reading", "node", "link", "chart"] as const satisfies readonly ElementKind[];

/**
 * What a whiteboard (space) is, chosen when it is made and never changed (2026-11-26): a diagram with an editor of its
 * own. A space without one is a free board (自由白板), drawn on with Excalidraw, as every space made before.
 */
export const SPACE_KINDS = ["mindmap", "loops"] as const;
export type SpaceKind = (typeof SPACE_KINDS)[number];
export const isSpaceKind = (value: unknown): value is SpaceKind => SPACE_KINDS.includes(value as SpaceKind);
/** what each kind of board is called on the page */
export const SPACE_KIND_NAMES: Record<SpaceKind | "free", string> = { free: "自由白板", mindmap: "心智圖", loops: "系統循環圖" };

export interface SpaceRecord {
  id: string;
  name: string;
  /** absent: a free board (自由白板) */
  kind?: SpaceKind;
  /** the uploaded file shown as the book's cover; absent for the plain coloured cover */
  coverFileId?: string;
  /** the group the space sits in on the bookshelf; absent when it is in none */
  groupId?: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * A space as the owner's bookshelf lists it. updatedAt is when the space itself (name, visibility, cover) changed;
 * editedAt is when it or anything on its canvas last did.
 */
export interface SpaceListItem extends SpaceRecord {
  editedAt: number;
}

/** a named section of the bookshelf; each space is in at most one */
export interface SpaceGroupRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

/** the colours a folder's icon may take (none: the usual grey) */
export const FOLDER_COLORS = ["red", "orange", "yellow", "green", "blue", "purple", "pink"] as const;
export type FolderColor = (typeof FOLDER_COLORS)[number];
export const isFolderColor = (value: unknown): value is FolderColor => FOLDER_COLORS.includes(value as FolderColor);

/** the line icons a folder may show instead of the usual folder (that one, the default, is not among them) */
export const FOLDER_ICONS = [
  "book", "note", "code", "bulb", "star", "flag", "tag", "globe", "music", "video", "image", "briefcase", "cap", "heart", "archive",
] as const;
export type FolderIconName = (typeof FOLDER_ICONS)[number];
export const isFolderIcon = (value: unknown): value is FolderIconName => FOLDER_ICONS.includes(value as FolderIconName);

/** a folder in the reading area's tree; folders nest without limit */
export interface FolderRecord {
  id: string;
  name: string;
  /** absent at the top of the tree */
  parentId?: string;
  /** its icon's colour, its own (subfolders do not take it); absent: none */
  color?: FolderColor;
  /** its own icon (subfolders do not take it); absent: the usual folder */
  icon?: FolderIconName;
  /** its place among the top folders, as the owner set it (0 first); absent below a folder */
  position?: number;
  createdAt: number;
  updatedAt: number;
}

/** an article in the reading area: a saved web page, or a note (one without a source) */
/**
 * how an article's body is written: markdown (absent), an HTML page, or a PDF's words (the PDF itself is kept beside
 * it, 文件裡上傳 PDF, 2026-12-05)
 */
export type ArticleFormat = "html" | "pdf";

/** a PDF uploaded to 文件 is at most this (its file, kept as it is) */
export const PDF_ARTICLE_MAX_BYTES = 50 * 1024 * 1024;

/** where the owner left a PDF article: its page (from 1) and how far down it (0 to 1) */
export interface PdfPlace { page: number; offset?: number }

export interface ArticleRecord {
  id: string;
  title: string;
  /** absent: 未分類 */
  folderId?: string;
  /** markdown, with mentions and coloured text as on cards; an HTML article's is HTML, cleaned (nothing in it runs) */
  body: string;
  /**
   * "html": its body is an HTML page, shown as it is and only read; "pdf": its body is the words of its PDF (pdfId),
   * read in the browser as it was uploaded, page by page (shared/src/pdf-text.ts), and the PDF is what is shown; absent:
   * markdown. Chosen when it is made
   */
  format?: ArticleFormat;
  /** a PDF article's file (GET /api/pdfs/<id>), which never changes */
  pdfId?: string;
  /** a PDF article read by itself: where the owner left it (kept apart from the article, no version) */
  pdfPlace?: PdfPlace;
  /** where it was saved from; absent for a note */
  sourceUrl?: string;
  /** a podcast episode's audio, played from where the podcast keeps it; set when saved from the inbox, or by the owner */
  audioUrl?: string;
  /** the date it is published on the blog (YYYY-MM-DD). Not an edit */
  publishedOn?: string;
  /** its summary on the blog, plain text. Not an edit */
  summary?: string;
  /** the summary is an AI 簡介 (2026-12-03): who wrote it and when; gone once the owner writes the summary themselves */
  brief?: ArticleBrief;
  /** AI 逐段大意 (2026-12-09): the gists of its parts, written with AI 簡介. Not an edit; kept with it in 文件 */
  briefSections?: BriefSections;
  /**
   * what clipping its page noticed (2026-12-08): x_unrecognized, an X post the server could not pick out of the page
   * (X may have changed its markup), so the article may hold X's buttons or other posts. Gone once the owner dismisses it
   */
  clipNote?: ClipNote;
  /** bumped by every write; a write names the version it was based on */
  version: number;
  createdAt: number;
  updatedAt: number;
  /**
   * where the owner last stopped its video or audio, in seconds from the start; absent: from the start. Kept apart
   * from the article (no version), and only an article read by itself carries it
   */
  playedTo?: number;
  /**
   * only an article still in the inbox (not kept in 文件) has it: when it came in, or was last translated; it leaves
   * the inbox (deleted) 30 days after. Such an article is the inbox's alone: no folder, not searched
   */
  inboxSince?: number;
  /** an inbox article sent in by the CLI or the connector under a name of its own (--source); absent: 存網址 or a feed */
  inboxSource?: string;
  /** when its text was last replaced by a translation; absent: never translated (or before 2026-11-24) */
  translatedAt?: number;
}

/** an article in a list: everything but its body */
export type ArticleListItem = Omit<ArticleRecord, "body" | "playedTo" | "clipNote" | "pdfPlace">;

/** what clipping a page noticed (ArticleRecord.clipNote) */
export type ClipNote = "x_unrecognized";
export const CLIP_NOTES: readonly ClipNote[] = ["x_unrecognized"];

/** a web page saved as an article; existing: the address was saved before, and that article is returned instead */
export interface ArticleImportResult {
  existing: boolean;
  article: ArticleRecord;
}

/** an e-book's file: told by its first bytes on upload, never by its name */
export type EbookFormat = "pdf" | "epub";

/** a PDF is at most this (once Notion's 5MiB a file on a free workspace, a little under that) */
export const BOOK_MAX_BYTES = 5_000_000;

/** an EPUB is at most this (2026-12-09, Paul's choice: books full of pictures are bigger than a PDF's 5MB) */
export const EPUB_MAX_BYTES = 50_000_000;

/** the most a book's file of this format may be */
export const ebookMaxBytes = (format: EbookFormat): number => format === "epub" ? EPUB_MAX_BYTES : BOOK_MAX_BYTES;

/**
 * A place in a book: a PDF page (from 1) and how far down it (0 to 1), or an EPUB CFI. Only where, never what is
 * there; a passage keeps its own words.
 */
export type EbookLocator = { kind: "pdf"; page: number; offset?: number } | { kind: "epub"; cfi: string };

/** how far the owner has read: where they were, and how much of the book that is (0 to 1) */
export interface EbookProgress {
  locator: EbookLocator;
  fraction: number;
}

/** an e-book on the 書庫 shelf; the owner's alone */
export interface EbookRecord {
  id: string;
  title: string;
  author?: string;
  format: EbookFormat;
  bytes: number;
  /** of the file, which never changes: one book per file, and the file's ETag */
  sha256: string;
  coverFileId?: string;
  /** 類型, which the shelf groups books by (books without a file have one too) */
  category?: string;
  progress?: EbookProgress;
  /** when progress was last recorded; the shelf goes by it */
  readAt?: number;
  /** bumped by a rename only; a rename names the version it was based on */
  version: number;
  createdAt: number;
  /** a rename or a new cover */
  updatedAt: number;
}

/**
 * a book on the shelf without a file (one read on paper, or elsewhere): what the blog's 書架 shows. Every change
 * names the version it was based on
 */
/** a category (類型) of the shelf, as the owner keeps them (in order); a book names it by its name */
export interface BookCategoryRecord {
  id: string; name: string;
  /** how many books on the shelf are in it (an e-book a book holds is that book) */
  books: number;
}

export interface BookRecord {
  id: string;
  title: string;
  author?: string;
  /** 類型, as the blog groups them (軟體工程, 思維模型…) */
  category?: string;
  /** how far it was read, 0 to 100 */
  percent: number;
  /** the month it was finished, YYYY-MM */
  finishedMonth?: string;
  /** its reading notes (讀書筆記): an article; a deleted one is none. (Until 2026-11-21 it could be a whiteboard: those
   * links stay in listed_books.notes_space_id, unread) */
  notesArticleId?: string;
  /** a cover image the owner uploaded; never on the blog */
  coverFileId?: string;
  /** the e-book holding its file, when one was added (the shelf shows them as one book); never on the blog */
  bookId?: string;
  version: number;
  createdAt: number;
  updatedAt: number;
}

/** what can be changed in a listed book; null takes a field off */
/** a change to an e-book: its name, its category (null or blank takes it off); either or both */
export interface EbookEdit { title?: string; category?: string | null }

export interface BookEdit {
  title?: string;
  author?: string | null;
  category?: string | null;
  percent?: number;
  finishedMonth?: string | null;
  notesArticleId?: string | null;
}

/** an uploaded book; existing: the same file was uploaded before, and that book is returned instead */
export interface EbookUploadResult {
  existing: boolean;
  book: EbookRecord;
  /** the book's info it was uploaded for, now linked to it */
  listed: BookRecord;
}

export type EbookSaveResult = { ok: true; book: EbookRecord } | { ok: false; conflict: { version: number } };

/** the colours a highlight comes in; one with no colour stored is yellow */
export const HIGHLIGHT_COLORS = ["yellow", "green", "blue", "pink"] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];
export const DEFAULT_HIGHLIGHT_COLOR: HighlightColor = "yellow";
export const highlightColor = (value: unknown): HighlightColor =>
  HIGHLIGHT_COLORS.includes(value as HighlightColor) ? (value as HighlightColor) : DEFAULT_HIGHLIGHT_COLOR;

/** how much of an article's text around a quote its locator keeps, each side */
export const ARTICLE_CONTEXT = 32;
/**
 * Where a quote is in an article: in the article's text as it reads with every space and line break taken out, where
 * the quote starts, and the text just before and after it (up to ARTICLE_CONTEXT characters each), so the quote is
 * found again after the article is edited elsewhere.
 */
export interface ArticleLocator { kind: "article"; start: number; prefix: string; suffix: string }
/** where a highlight is in what it is from: a place in a book, or a spot in an article's text */
export type HighlightLocator = EbookLocator | ArticleLocator;

/** what a highlight is from: a book in the 書庫, or an article in the reading area */
export interface HighlightDoc { kind: "book" | "article"; id: string }

/** at most this many characters in a highlight's `where` and `source` */
export const HIGHLIGHT_FIELD_MAX = 200;

/**
 * A highlighted quote (畫線), made while reading (it has a place in a book or an article, which keeps it marked) or
 * typed in by hand in a space (no place; from a paper book, say). Its cards in spaces all show it alike
 * (elements.card_id is its id). The owner's alone.
 */
export interface HighlightRecord {
  id: string;
  quote: string;
  color: HighlightColor;
  /** the book or article it is from; absent for a source typed by hand, or none */
  doc?: HighlightDoc;
  /** made in a reader: where it is in `doc`; absent when typed in by hand */
  locator?: HighlightLocator;
  /** where, as people say it: "p.12", an EPUB chapter's name, or what was typed; "" when none */
  where: string;
  /** typed by hand when there is no doc ("原子習慣 p.32") */
  source?: string;
  version: number;
  createdAt: number;
  updatedAt: number;
}

/** a new highlight: made in a reader (doc and locator), or typed in by hand (a doc and where, a source, or neither) */
export interface HighlightInput {
  quote: string;
  color?: HighlightColor;
  doc?: HighlightDoc;
  locator?: HighlightLocator;
  where?: string;
  source?: string;
}

/**
 * A change to a highlight, based on version `base`. One made in a reader takes a colour only (its quote is the book's
 * words); one typed in by hand takes anything (doc null and source null take them away).
 */
export interface HighlightChange {
  base: number;
  color?: HighlightColor;
  quote?: string;
  doc?: HighlightDoc | null;
  where?: string;
  source?: string | null;
}

/** a highlight as listed: its name, what it is from (deleted: kept, but no longer there), and its cards in spaces */
export interface HighlightItem {
  highlight: HighlightRecord;
  label: string;
  doc?:
    | { kind: "book"; id: string; title: string; format: EbookFormat; deleted?: true }
    | { kind: "article"; id: string; title: string; deleted?: true };
  /** the first one made first */
  placements: CardPlacement[];
}

/** the answer to a highlight write: the highlight as stored, or the newer one that refused it */
export type HighlightSaveResult = { ok: true; highlight: HighlightRecord } | { ok: false; conflict: HighlightRecord };

/** an RSS or Atom subscription; url is the feed's own address */
export interface FeedRecord {
  id: string;
  url: string;
  title: string;
  siteUrl?: string;
  /** the group the subscription sits in, in the inbox's side column; absent when it is in none */
  groupId?: string;
  createdAt: number;
  updatedAt: number;
}

/** to be done; done; given up (不做了) */
export const TODO_STATES = ["open", "done", "dropped"] as const;
export type TodoState = (typeof TODO_STATES)[number];
/** how long a todo and what came of it may be, in characters */
export const TODO_TEXT_MAX = 300;
/** 待辦: one thing the owner wants to do, in a sentence */
export interface TodoRecord {
  id: string;
  text: string;
  state: TodoState;
  /** what came of it, in a sentence; shown once it is done */
  result?: string;
  /** when it was done or dropped; absent while it is to be done */
  endedAt?: number;
  /** the day whose review it was taken from (和 AI 一起回顧), and the article, highlight, book or board it was about */
  day?: string;
  sourceId?: string;
  /** the conversation of 問 AI it is worked on in, while that is there, and the notes saved from it (articles of 文件) */
  threadId?: string;
  noteIds?: string[];
  version: number;
  createdAt: number;
  updatedAt: number;
}

/** a named section of the inbox's subscriptions; each subscription is in at most one, and groups do not nest */
export interface FeedGroupRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

/** a subscription as listed: how many entries wait in the inbox, and how the last fetch went */
export interface FeedListItem extends FeedRecord {
  unread: number;
  fetchedAt?: number;
  /** why the last fetch failed; absent once one succeeds */
  lastError?: string;
}

export interface FeedSubscribeResult {
  /** the address was subscribed to before */
  existing: boolean;
  feed: FeedRecord;
}

/** how many days the inbox keeps what it brings in: entries published before then are not brought in, and entries
 * not saved or skipped by then leave */
export const INBOX_DAYS = 30;
/** at most this many entries are listed at once; the rest follow as these are saved or skipped */
export const INBOX_LIMIT = 500;

/** an article still in the inbox (not kept in 文件), as the inbox shows it: its full text was fetched or sent in */
export interface InboxArticleInfo {
  id: string;
  /** its title now (a translation's, once translated) */
  title: string;
  /** when it came in, or was last translated: it is deleted INBOX_DAYS after, unless kept in 文件 */
  inboxSince: number;
  translatedAt?: number;
  format?: ArticleFormat;
  /** a podcast episode's audio */
  audio?: true;
  /** a podcast episode's transcript is in it (from its feed, or made from its audio) */
  transcript?: true;
  /** when its text last changed: after translatedAt, something (a transcript) came in since it was translated */
  updatedAt?: number;
}

interface InboxItemBase {
  /** a feed entry's id; for an article sent in (origin saved), the article's */
  id: string;
  /** "" for something sent in without an address */
  url: string;
  /** as it came in (an entry's own title, also once its article is translated) */
  title: string;
  summary: string;
  publishedAt?: number;
  /** when this server first saw it (an entry), or when it came in (an article sent in) */
  fetchedAt: number;
  /** a podcast episode: how long it runs, when the feed says */
  audio?: { durationSec?: number };
  /** the entry's picture (http(s)), as the feed gives it: its cover, else the first picture in its text */
  image?: string;
  /** when it was kept or skipped (only in the lists of those) */
  handledAt?: number;
  /** the article it was kept as in 文件 (only in the list of those kept) */
  articleId?: string;
  /** the article it was kept as has since been deleted (only in the list of those kept) */
  articleGone?: true;
  /** its full text, still in the inbox */
  article?: InboxArticleInfo;
}

/**
 * one thing waiting in the inbox: an entry a subscription brought in, or an article sent in (存網址: the web clipper,
 * save_url, think article save; or under a name of its own: think inbox add --source)
 */
export type InboxItem = InboxItemBase & (
  | { origin: "feed"; feedId: string; feedTitle: string }
  | { origin: "saved"; /** the name it was sent under; absent: 存網址 */ source?: string }
);

/** the rows of the inbox's side column besides the subscriptions: 存網址 (source null) and each --source, with how many wait */
export interface InboxSourceCount { source: string | null; unread: number }

/** what fetching an entry's full text (閱讀) came to */
export interface InboxReadResult {
  /** the article: still in the inbox, or (inDocs) one kept in 文件 from the same address before */
  article: { id: string; title: string };
  /** in 文件 already: the entry is counted as kept, and the article opens there */
  inDocs: boolean;
}

/** the entries dealt with, listed apart from the inbox: skipped ones can go back to it or be saved after all */
export const HANDLED_INBOX_STATES = ["skipped", "saved"] as const;
export type HandledInboxState = (typeof HANDLED_INBOX_STATES)[number];

export interface FeedRefreshResult {
  feedId: string;
  /** new entries brought into the inbox */
  added: number;
  error?: string;
}

/** one subscription of an OPML file: added, already there, or why not */
export interface OpmlImportRow {
  url: string;
  title: string;
  status: "added" | "existing" | "failed";
  feedId?: string;
  error?: string;
}

/** the answer to an article write: the article as stored, or the newer version that refused it */
export type ArticleSaveResult = { ok: true; article: ArticleRecord } | { ok: false; conflict: { version: number } };

export interface ElementInput {
  id: string;
  kind: ElementKind;
  /** searchable text: sticky text / markdown / image title / frame name / text on shapes */
  text: string;
  /** the canvas library's raw element JSON */
  data: unknown;
}

export interface ElementRecord extends ElementInput {
  spaceId: string;
  version: number;
  updatedAt: number;
  /** the shared card this element is a copy of (the copies in other spaces have the same one); absent when never shared */
  cardId?: string;
}

export interface SaveBatch {
  upserts: ElementInput[];
  deletes: string[];
  /** the server version each upsert/delete was based on (0 = a new element). Absent: no check (tabs from before P9). */
  base?: Record<string, number>;
  /** with base: write nothing if any element conflicts (the CLI's changes hang together, e.g. an arrow and its two ends) */
  atomic?: boolean;
}

/** an element the server did not write because its copy changed after the version the writer based its change on */
export interface ElementConflict {
  id: string;
  version: number;
  deleted: boolean;
}

export interface SaveResult {
  savedAt: number;
  /** new server version of every element written, upserts and deletes alike */
  versions: Record<string, number>;
  /** elements not written because the server's copy changed since `base` */
  conflicts: ElementConflict[];
  /** the space's revision after this save */
  revision: number;
}

/**
 * The owner's Excalidraw library, one for the whole site (every space, every device): the items as Excalidraw hands
 * them over, kept as they are
 */
export interface LibraryRecord {
  items: unknown[];
  version: number;
  updatedAt: number;
}
