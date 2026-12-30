import type { ConnectorCall } from "./connector-call";
import type { ArticleBrief, BriefSections, ArticleVersion, ArticleVersionCause, ArticleVersionItem, PdfPlace } from "@think/shared";
import type { AgentFailure, AgentJob, AgentJobStatus, AgentProposalStatus, AgentScope, AgentStepView, AgentThread, AgentTokens } from "@think/shared";
import type { Account, AccountBasics, AccountStatus } from "./account";
import type { ApiTokenRecord } from "@think/shared";
import type { Feed, FeedEntry } from "./feed";
import type { CanvasElement, SavePlan, StoredVersion } from "./canvas";
import type { CardCopy, CopyUpdate } from "./shared-card";
import type { ElementInput } from "@think/shared";
import type { Space } from "./space";
import type { DayActivity, ReviewSettings, View } from "./day-activity";
import type { ReviewChat } from "./review-chat";
import type { SpaceGroup } from "./space-group";
import type { Asking, Todo } from "./todo";
import type { FeedGroup } from "./feed-group";
import type { Folder } from "./folder";
import type { Article } from "./article";
import type { Ebook } from "./ebook";
import type { Highlight } from "./highlight";
import type { Library } from "./library";
import type { Book } from "./book";
import type { BookCategory } from "./book-category";
import type { ArticleListItem, EbookFormat, HandledInboxState, HighlightDoc, InboxItem } from "@think/shared";

/**
 * Repositories the application layer works through. They are defined here, by the domain, and implemented in
 * infrastructure/.
 */
export interface SpaceRepository {
  /** created_at DESC, excludes deleted and the card box (domain/card-box) */
  list(): Space[];
  /** excludes deleted and the card box */
  get(id: string): Space | undefined;
  /** the card box (domain/card-box), once it was made */
  cardBox(): Space | undefined;
  /** makes the card box */
  addCardBox(id: string, now: number): Space;
  add(space: Space): void;
  save(space: Space): void;
  /** soft delete; false when missing or already deleted */
  remove(id: string, now: number): boolean;
  /** bumped by every change to the space or its canvas; undefined for a missing or deleted space */
  revision(id: string): number | undefined;
  bumpRevision(id: string): void;
  /**
   * bumped when a write in another space rewrites one of this space's shared cards (domain/shared-card); kept apart
   * from the revision, which tells an open canvas someone else changed it; undefined for a missing or deleted space
   */
  cardRevision(id: string): number | undefined;
  bumpCardRevision(id: string): void;
  /** takes every space (deleted ones too) out of the group; nothing else changes */
  ungroupAll(groupId: string): void;
}

export interface SpaceGroupRepository {
  /** created_at ASC, excludes deleted */
  list(): SpaceGroup[];
  /** excludes deleted */
  get(id: string): SpaceGroup | undefined;
  /** false for a missing or deleted group */
  exists(id: string): boolean;
  add(group: SpaceGroup): void;
  save(group: SpaceGroup): void;
  /** soft delete; false when missing or already deleted */
  remove(id: string, now: number): boolean;
}

export interface ElementRepository {
  /** a space's live elements */
  listInSpace(spaceId: string): CanvasElement[];
  /**
   * the highest z-order index (`data.index`) any element of the space ever had, deleted ones too; null for none:
   * what the server adds goes above it, so it never shares an index with an element an open canvas still holds deleted
   */
  topIndex(spaceId: string): string | null;
  /** live or deleted */
  find(id: string): (CanvasElement & { deleted: boolean }) | undefined;
  /** what the server holds for each id, live or deleted; ids it never saw are left out */
  storedVersions(ids: Iterable<string>): Map<string, StoredVersion>;
  /** every copy of these shared cards, live or deleted, each card's in the order its copies were made */
  copiesOf(cardIds: Iterable<string>): CardCopy[];
  /** where the live copies of these shared cards are, in the order they were made */
  liveCopiesOf(cardIds: Iterable<string>): { id: string; spaceId: string; cardId: string }[];
  /** a card deleted from every board: its copies on boards in the trash do not come back with them */
  keepCardGone(cardId: string): void;
  /** makes the plan's writes and keeps the search index and relation links in step */
  apply(spaceId: string, plan: SavePlan, now: number): void;
  /** rewrites other copies of shared cards; live ones are indexed again */
  applyCopyUpdates(updates: readonly CopyUpdate[], now: number): void;
  /** a new copy of a shared card, at version 1 */
  addCopy(spaceId: string, input: ElementInput, cardId: string, now: number): void;
  /** puts the elements into a card, or (null) takes them out of theirs; their content and version stay as they are */
  setCard(ids: readonly string[], cardId: string | null): void;
  /** soft-deletes these live elements, each in its own space */
  removeEach(elements: readonly { id: string; spaceId: string }[], now: number): void;
  /** soft-deletes every live element of the space */
  removeAllInSpace(spaceId: string, now: number): void;
  /** for each space, when an element on its canvas was last written or deleted */
  lastChangeBySpace(): Map<string, number>;
  /** a mind map's live nodes without a parent: its centre (domain/mind-map) */
  mindRoots(spaceId: string): string[];
  /** a causal loop diagram's live chart (its settings): one, or none in old data */
  diagramCharts(spaceId: string): string[];
}

export interface FolderRepository {
  /** by name, excludes deleted */
  list(): Folder[];
  /** excludes deleted */
  get(id: string): Folder | undefined;
  add(folder: Folder): void;
  save(folder: Folder): void;
  /** soft delete; false when missing or already deleted */
  remove(id: string, now: number): boolean;
  /** true while a live folder or article sits directly in it */
  hasContents(id: string): boolean;
}

/**
 * the articles in 文件: an article still in the inbox (InboxArticleRepository) is not among them, as if it were not
 * there, except to findBySourceUrl
 */
export interface ArticleRepository {
  /** newest change first, without bodies; folderId null: only 未分類; undefined: every article */
  list(opts: { folderId?: string | null }): ArticleListItem[];
  /** excludes deleted */
  get(id: string): Article | undefined;
  /** the oldest live article saved from this address, in 文件 or in the inbox: an address is saved once */
  findBySourceUrl(url: string): Article | undefined;
  /** also indexes it for search and records its mentions */
  add(article: Article): void;
  /**
   * also indexes it again (a move keeps updatedAt). New words keep the old ones as a version (文章的版本歷史) by the
   * rules; `cause` (edit unless given) says why they were replaced
   */
  save(article: Article, cause?: ArticleVersionCause): void;
  /** soft delete, dropping its search entry and mention links; false when missing or already deleted */
  remove(id: string, now: number): boolean;
  /** where its video or audio was last stopped (0: from the start); leaves the article's version and updatedAt be */
  savePlayed(id: string, seconds: number, now: number): void;
  /** where the owner left a PDF article (kept apart from it: no version, last write wins) */
  savePdfPlace(id: string, place: PdfPlace, now: number): void;
}

/**
 * the articles still in the inbox (not kept in 文件): the same table, but none of them searched, mentioning, listed
 * nor read by 文件. What can be done with one is only this: read it, translate or transcribe it, keep it, drop it
 */
/** an article sent in and dealt with: skipped (still in the inbox) or kept in 文件 (gone: deleted from there since) */
export type SentInHandled = Omit<Article, "body"> & { handledAt: number; gone?: true };

export interface InboxArticleRepository {
  /** a live article in the inbox, also a skipped one */
  get(id: string): Article | undefined;
  /**
   * the ones sent in (no live subscription's entry fetched them) and not skipped, the newest in first, without bodies;
   * source null: 存網址's (sent under no name), a name: those sent under it, undefined: all
   */
  sentIn(opts: { source?: string | null }): Omit<Article, "body">[];
  /** how many sent-in articles wait, per name they were sent under (null: 存網址) */
  sentInCounts(): { source: string | null; unread: number }[];
  /** the live inbox article sent in with this key */
  byKey(key: string): Article | undefined;
  /** not indexed: nothing finds it but the inbox */
  add(article: Article): void;
  /** its text and its place in the inbox */
  save(article: Article): void;
  /**
   * kept in 文件 (keepArticle): written as an article of 文件, then indexed and its mentions recorded. One sent in (no
   * live subscription's entry fetched it) notes `now` and the name it was sent under, for `handled`
   */
  keep(article: Article, now: number): void;
  /** deleted for good, with where it was played; an entry fetched as it lets go of it */
  remove(id: string): void;
  /**
   * the expiry's to delete: not skipped and in the inbox since before `before`; skipped, one sent in before `before`
   * (thirty days from its skip), one an entry fetched before `skippedBefore` (the grace for 復原)
   */
  expired(before: number, skippedBefore: number): string[];
  /**
   * the ones sent in and dealt with, the latest first (source as in sentIn): skipped ones still in the inbox, and
   * those kept in 文件 since `since` (gone: deleted from 文件 since), inboxSource the name they were sent under
   */
  handled(opts: { state: HandledInboxState; source?: string | null; since: number }): SentInHandled[];
  /** a highlight, a mention or an article card points at it (none should: it is kept rather than deleted) */
  pointedAt(id: string): boolean;
}

/** an article wherever it is, for the work that is done the same in 文件 and in the inbox: translating, transcribing */
/** 文章的版本歷史: an article's past versions, newest first (kept by the article repositories' saves) */
export interface ArticleHistoryRepository {
  list(articleId: string): ArticleVersionItem[];
  get(articleId: string, versionId: string): ArticleVersion | undefined;
  /** about how many bytes every article's history takes */
  bytes(): number;
}

export interface AnyArticleRepository {
  get(id: string): Article | undefined;
  /**
   * its title, text, version and when it was translated: indexed again only while it is in 文件, where its old words are
   * kept as a version (by another writer: `other` unless given)
   */
  save(article: Article, cause?: ArticleVersionCause): void;
  /**
   * AI 簡介 written: the article's summary, and who wrote it. Not an edit (version and updatedAt stay); false when the
   * article is gone
   */
  setBrief(id: string, summary: string, brief: ArticleBrief): boolean;
  /** AI 逐段大意: the gists of its parts (null: none). Not an edit */
  setBriefSections(id: string, sections: BriefSections | null): boolean;
  /** what clipping its page noticed is put away (in 文件 or the inbox alike); false when it had none, or is gone */
  dismissClipNote(id: string): boolean;
}

export interface EbookRepository {
  /** the books read or added last first (a book never read counts from when it was added); excludes deleted */
  list(): Ebook[];
  /** excludes deleted */
  get(id: string): Ebook | undefined;
  /** the live book made from the file with this sha256 */
  findBySha(sha256: string): Ebook | undefined;
  add(book: Ebook): void;
  /** recording progress keeps updatedAt */
  save(book: Ebook): void;
  /** soft delete; false when missing or already deleted */
  remove(id: string, now: number): boolean;
  /**
   * lets go of the files (file_drops says which to remove) and the cover of the books deleted before this; their rows
   * stay, for the names of their highlights. How many
   */
  dropFiles(deletedBefore: number, now: number): number;
}

export interface HighlightRepository {
  /** excludes deleted */
  get(id: string): Highlight | undefined;
  /** the live ones among these ids */
  getMany(ids: Iterable<string>): Map<string, Highlight>;
  /** a book's or article's live highlights, the first made first */
  listForDoc(docId: string): Highlight[];
  /** the newest first */
  recent(limit: number): Highlight[];
  /** also indexes it for search */
  add(highlight: Highlight): void;
  /** also indexes it again */
  save(highlight: Highlight): void;
  /** soft delete, dropping its search entry; false when missing or already deleted */
  remove(id: string, now: number): boolean;
}

/** what a highlight is from, live or deleted (a deleted book or article still names its highlights 已刪除) */
export interface HighlightDocReader {
  /** undefined when there never was one of that kind with that id; `format` is a book's, and "pdf" for a PDF article */
  find(doc: HighlightDoc): { title: string; deleted: boolean; format?: EbookFormat } | undefined;
}

export interface FeedRepository {
  /** by title, excludes deleted */
  list(): Feed[];
  /** excludes deleted */
  get(id: string): Feed | undefined;
  /** the live subscription to this feed address */
  findByUrl(url: string): Feed | undefined;
  add(feed: Feed): void;
  save(feed: Feed): void;
  /** soft delete; false when missing or already deleted */
  remove(id: string, now: number): boolean;
  /** takes every subscription (deleted ones too) out of the group; nothing else changes */
  ungroupAll(groupId: string): void;
}

export interface TodoRepository {
  /** every one, in the order they were added */
  all(): Todo[];
  /** what is to be done, the newest first */
  open(): Todo[];
  /** what was done or dropped, the last ended first */
  ended(limit: number): Todo[];
  get(id: string): Todo | undefined;
  add(todo: Todo): void;
  save(todo: Todo): void;
  /** the open ones a review would ask about: never asked about first, then the longest ago; the oldest first of these */
  toAsk(asking: Asking): Todo[];
  /** notes that they were asked about (no change of theirs: their versions stay) */
  markAsked(ids: readonly string[], now: number): void;
  /** the one worked on in this conversation */
  ofThread(threadId: string): Todo | undefined;
  /** the conversations todos are worked on in, with what each todo says */
  threads(): { threadId: string; text: string }[];
  /** what it is worked on in, and the notes that came of it (no change of it either) */
  setThread(id: string, threadId: string): void;
  setNotes(id: string, noteIds: readonly string[]): void;
}

export interface FeedGroupRepository {
  /** created_at ASC, excludes deleted */
  list(): FeedGroup[];
  /** excludes deleted */
  get(id: string): FeedGroup | undefined;
  /** false for a missing or deleted group */
  exists(id: string): boolean;
  add(group: FeedGroup): void;
  save(group: FeedGroup): void;
  /** soft delete; false when missing or already deleted */
  remove(id: string, now: number): boolean;
}

/** how a feed was last fetched: this server's own, never synced */
interface FeedFetchState {
  fetchedAt?: number;
  etag?: string;
  lastModified?: string;
  lastError?: string;
}

export type InboxState = "new" | "saved" | "skipped";

/** a subscription's entry in the inbox */
export type FeedInboxItem = Extract<InboxItem, { origin: "feed" }>;

export type StoredInboxItem = FeedInboxItem & {
  /** the entry's guid within its feed */
  guid: string;
  state: InboxState;
  /** the article it was fetched or kept as (in the inbox or in 文件) */
  articleId?: string;
  /** a podcast episode's audio */
  audioUrl?: string;
};

/** what the subscriptions brought in; only on this server */
export interface InboxRepository {
  fetchState(feedId: string): FeedFetchState;
  /**
   * error undefined: the fetch succeeded (an earlier error is cleared). version given: the feed answered with new content,
   * and these (possibly none) are its validators from now on; otherwise the ones stored are kept
   */
  recordFetch(feedId: string, state: { fetchedAt: number; version?: { etag?: string; lastModified?: string }; error?: string }): void;
  /** the feed answered "unchanged", or could not be read: its entries still count as seen, so none comes back as new */
  touchEntries(feedId: string, now: number): void;
  /** entries not seen before go in as new (fresh: whether one qualifies); every entry still in the feed is marked seen */
  addEntries(feedId: string, entries: FeedEntry[], now: number, fresh: (e: FeedEntry) => boolean, newId: () => string): number;
  /** every entry of a live subscription, new, saved or skipped, the first seen first (匯出所有資料) */
  everything(): (FeedInboxItem & { state: InboxState })[];
  /** new entries first seen at or after `since`, newest first; feedId: only that subscription's */
  inbox(opts: { since: number; feedId?: string }): FeedInboxItem[];
  /** new entries first seen at or after `since`, per subscription */
  unreadCounts(since: number): Map<string, number>;
  get(id: string): StoredInboxItem | undefined;
  /** saved or skipped at `now` (new: back in the inbox) */
  setState(id: string, state: InboxState, now: number, articleId?: string): void;
  /**
   * its full text was fetched as this article, still in the inbox: it stays new, and its thirty days start again now
   * (the article's too), so the two leave together
   */
  attachArticle(id: string, articleId: string, now: number): void;
  /** the live entries fetched as this article */
  entriesOf(articleId: string): StoredInboxItem[];
  /** the subscription's entries whose article is still in the inbox: their article ids */
  heldArticlesOf(feedId: string): string[];
  /** saved or skipped entries, the latest dealt with first; feedId: only that subscription's */
  handled(opts: { state: HandledInboxState; feedId?: string }): FeedInboxItem[];
  /** a skipped entry goes back to the inbox as if first seen at `now` (thirty days again); false when not skipped */
  restore(id: string, now: number): boolean;
  removeForFeed(feedId: string): void;
  /** every new entry of the feed whose full text was not fetched becomes skipped at `now`; how many */
  skipAll(feedId: string, now: number): number;
  /** drops entries no longer seen in their feed since `seenBefore` (not one whose article is still in the inbox); how many */
  prune(seenBefore: number): number;
}

export interface LibraryRepository {
  /** the empty library, at version 0, until one is saved */
  get(): Library;
  save(library: Library): void;
}



/** what an AI 生成 message wrote, kept to undo it: what was there before, and the version (or revision) after */
export interface AgentChangeRecord { seq: number; kind: AgentScope; targetId: string; before: unknown; version: number }

/**
 * what an AI 生成 message proposes (docs/superpowers/specs/2026-12-02-ai-proposals-design.md): the content as it would
 * be (an article's: { before, after }), on the version it was proposed on; written only when the owner applies it
 */
export interface AgentProposalRecord {
  id: string; scope: AgentScope; scopeId: string;
  /** the newest message that added to it: the conversation shows it there */
  jobId: string;
  status: AgentProposalStatus; base: number; content: unknown; places: number; createdAt: number; updatedAt: number;
}

/** how an AI 生成 message ended */
interface AgentJobEnd {
  status: Exclude<AgentJobStatus, "running">; reply: string; steps: AgentStepView[];
  limited?: boolean; error?: AgentFailure; detail?: string;
  /** when it ended and what it used; absent: not known (the server restarted while it ran) */
  used?: AgentJobUsed;
}

/** what a message used (docs/adr/0110-agent-usage.md): how many times the model was asked, and the tokens of the answers that said (none did: absent) */
export interface AgentJobUsed {
  endedAt: number; asks: number;
  tokens?: AgentTokens;
}

/** AI 生成's conversations (docs/superpowers/specs/2026-11-25-ai-agent-design.md) */
export interface AgentRepository {
  /** an article's or whiteboard's threads, the one used last first */
  threads(scope: AgentScope, scopeId: string): AgentThread[];
  /** every place's threads, the one used last first, at most `limit` */
  allThreads(limit: number): { scope: AgentScope; scopeId: string; thread: AgentThread }[];
  thread(scope: AgentScope, scopeId: string, id: string): AgentThread | undefined;
  /** adds a thread, and lets the oldest go past `keep` there (with their messages) */
  addThread(scope: AgentScope, scopeId: string, thread: AgentThread, keep: number): void;
  /** removes a thread, its messages and what they kept to undo */
  deleteThread(id: string): void;
  /** a thread's messages, oldest first (with what each wrote) */
  jobs(threadId: string): AgentJob[];
  job(scope: AgentScope, scopeId: string, id: string): AgentJob | undefined;
  /** adds a message (and the thread was used now); the oldest past `keep` on the thread go (never one that runs) */
  addJob(scope: AgentScope, scopeId: string, job: AgentJob, keep: number): void;
  /** how it ended, only while it runs: false when it no longer does */
  finish(id: string, end: AgentJobEnd): boolean;
  /** what a message wrote, in order */
  addChange(jobId: string, change: Omit<AgentChangeRecord, "seq">): void;
  changes(jobId: string): AgentChangeRecord[];
  setUndone(id: string): void;
  /** every message still running, as failed (`interrupted`) */
  failRunning(): void;
  /** the thread an outside source's proposals are kept on there (its newest), if it made one before */
  threadOfSource(scope: AgentScope, scopeId: string, source: string): string | undefined;
  /** every proposal that waits, the one added to last first, with who made it from outside (none: a message of the owner's) */
  pendingProposals(): (AgentProposalRecord & { source?: string })[];
  /** the proposal waiting for the owner there (one at most) */
  pendingProposal(scope: AgentScope, scopeId: string): AgentProposalRecord | undefined;
  proposal(scope: AgentScope, scopeId: string, id: string): AgentProposalRecord | undefined;
  /** adds a proposal, or writes a kept one again (its message, content, places) */
  putProposal(proposal: AgentProposalRecord): void;
  /** how a pending proposal ended */
  endProposal(id: string, status: Exclude<AgentProposalStatus, "pending">, now: number): void;
  /** a proposal that came to change nothing */
  dropProposal(id: string): void;
}

/** a client that registered itself for the Claude connector (RFC 7591) */
export interface OAuthClient { id: string; name: string; redirectUris: string[]; createdAt: number }

/** one time the owner allowed a client: its current tokens, as their SHA-256 */
export interface OAuthConnection {
  id: string; clientId: string; epoch: number; scope: string;
  accessHash: string; accessExpiresAt: number; refreshHash: string; createdAt: number; usedAt: number;
  /** the refresh token this one replaced, and when: taken again for a moment (a retry) */
  replacedRefreshHash?: string; rotatedAt?: number;
}

export interface OAuthRepository {
  addClient(client: OAuthClient): void;
  getClient(id: string): OAuthClient | undefined;
  /** forgets clients registered before this time that never got a connection */
  removeUnusedClients(before: number): void;
  /** forgets all but the newest `max` clients that never got a connection */
  keepNewestUnusedClients(max: number): void;
  /** the client got a connection: it is kept from now on */
  markConnected(clientId: string, at: number): void;
  addConnection(connection: OAuthConnection): void;
  byAccessHash(hash: string): OAuthConnection | undefined;
  /** the connection whose refresh token, or the one it just replaced, this is */
  byRefreshHash(hash: string): OAuthConnection | undefined;
  /** gives the connection new tokens (the old ones stop working; the old refresh token is kept as the replaced one) */
  rotate(id: string, tokens: { accessHash: string; accessExpiresAt: number; refreshHash: string; usedAt: number }): void;
  touch(id: string, usedAt: number): void;
  /** every connection with its client's name, newest first */
  list(): (OAuthConnection & { clientName: string })[];
  /** false when there was no such connection */
  remove(id: string): boolean;
}

/** the calls to the connector's tools (domain/connector-call.ts) */
export interface ConnectorCallRepository {
  add(call: ConnectorCall): void;
  /** forgets those made before this time */
  forgetBefore(at: number): void;
}

/** 多帳號: the accounts, in a database of their own (accounts.db) */
export interface AccountRepository {
  /** every account, oldest first, with its hosts */
  all(): Account[];
  /** adds the account or replaces it (its hosts, Google account, last seen and quota are kept) */
  save(account: AccountBasics): void;
  setStatus(accountId: string, status: AccountStatus): void;
  /** its database was made now (only the first time counts) */
  markDbMade(accountId: string, at: number): void;
  /** the account's hosts become these; a host another account has is refused (it throws) */
  setHosts(accountId: string, hosts: string[]): void;
  /** the Google account it signs in with (null: none); one another account has is refused (it throws) */
  setGoogle(accountId: string, google: { sub: string; email: string } | null): void;
}


/** an account's own API tokens (多帳號 Task 3), kept as their SHA-256 */
export interface ApiTokenRepository {
  /** every token, newest first */
  list(): ApiTokenRecord[];
  add(token: ApiTokenRecord & { hash: string }): void;
  /** the token with this hash */
  byHash(hash: string): ApiTokenRecord | undefined;
  markUsed(id: string, at: number): void;
  /** false when there is no such token */
  remove(id: string): boolean;
}

/** books listed without a file */
export interface BookRepository {
  /** the most recently finished first, then the ones being read, then the rest; newest first within each */
  list(): Book[];
  get(id: string): Book | undefined;
  /** the book (not deleted) whose file that e-book is */
  linkedTo(bookId: string): string | undefined;
  add(book: Book): void;
  save(book: Book): void;
  remove(id: string, now: number): boolean;
}

export interface BookCategoryRepository {
  /** in the owner's order */
  list(): BookCategory[];
  add(category: BookCategory): void;
  save(category: BookCategory): void;
  remove(id: string): void;
  /** every category a book on the shelf (with a file or without) has, as kept, the earliest given first */
  usedNames(): string[];
  /** how many books on the shelf each category has, by name */
  counts(): Map<string, number>;
  /**
   * every book in `from` is in `to` instead (null: none), a new version each (what an open page had is then stale);
   * when it was last changed stays, so the shelf's order does not move
   */
  recategorize(from: string, to: string | null): void;
}

/** something in the trash, as its repository finds it (the trash: docs/superpowers/specs/2026-12-03-trash-design.md) */
export interface TrashEntry {
  kind: "article" | "space";
  id: string;
  title: string;
  /** a space's kind, as stored (null: 自由白板) */
  boardKind: string | null;
  /** the folder path or group name it was in; absent: 未分類 / no group */
  place?: string;
  /** it was in a folder or group that is deleted too */
  placeGone: boolean;
  deletedAt: number;
}

/** a file that went for good with what used it: its disk copy and R2's are removed after */
export type DroppedFile =
  | { kind: "image"; id: string } | { kind: "page"; id: string } | { kind: "pdf"; id: string } | { kind: "attachment"; id: string }
  | { kind: "video"; id: string; format: string } | { kind: "book"; id: string; format: string };

export interface TrashRepository {
  /** newest deleted first */
  list(): TrashEntry[];
  /** undefined when not in the trash (missing, live, or an inbox article) */
  find(id: string): Pick<TrashEntry, "kind" | "deletedAt"> | undefined;
  /**
   * brings it back where it was (its folder or group, when still there), searchable and mentioning again; a space with
   * the elements that went with it. undefined when not in the trash
   */
  restore(id: string, now: number): Pick<TrashEntry, "kind" | "id"> | undefined;
  /**
   * removes these (in the trash) for good: their rows, elements, links, search, AI threads, and the images, videos and
   * 互動頁 nothing else uses (their rows; file_drops says which files to remove). The number removed
   */
  purge(ids: string[], now: number): number;
  /** in the trash since before this */
  deletedBefore(before: number): string[];
  /** about how many bytes these (all in the trash, when absent) take: their words and the files only they use */
  bytes(ids?: string[]): number;
}

/** an image or video nothing names (domain/unused-files.ts) */
export interface UnusedFile {
  kind: "image" | "video";
  id: string;
  /** when it was first found unused */
  since: number;
  bytes: number;
  /** an image's */
  width?: number;
  height?: number;
  /** a video's */
  format?: string;
}

export interface UnusedFileRepository {
  /** when the account was last read for the files it names; null: never */
  checkedAt(): number | null;
  /**
   * reads the whole account: marks (since now) the images and videos uploaded before uploadedBefore that nothing names,
   * and lets go of the marks of those named again
   */
  check(now: number, uploadedBefore: number): void;
  /** the marked ones, the newest mark first */
  list(): UnusedFile[];
  /** marked before this */
  markedBefore(before: number): string[];
  /**
   * removes for good these marked files, checked again first: what is named since stays (its mark goes). Their rows go,
   * file_drops says which to remove from disk and R2. The number removed
   */
  purge(ids: string[], now: number): number;
  /** an image's or video's kind; undefined: no such file */
  kindOf(id: string): "image" | "video" | undefined;
  /** something now names it: anything but an article's old versions */
  usedNow(id: string): boolean;
  /**
   * removes it for good (from 版本歷史: only old versions may still show it), as purge does; in_use when anything but
   * an old version names it
   */
  remove(id: string, now: number): "removed" | "in_use" | "missing";
}

/** what was opened on which day, and what each day had (domain/day-activity.ts) */
export interface DayActivityStore {
  /**
   * remembers it was opened on that day (once a day; the first time's moment), adds how long to what the day had of it,
   * and notes when that came to having read it (domain/reading.ts). false: no such live article, e-book or space. A review written into the inbox before 2026-12-25 is not remembered, but is true
   */
  record(view: View & { day: string; at: number }): boolean;
  /** the default until saved */
  settings(): ReviewSettings;
  saveSettings(settings: ReviewSettings): void;
  /** what that day had, as it is now: what was read or highlighted on it, and what was made between its bounds */
  activity(day: string, bounds: [number, number], now: number): DayActivity;
  /** what was opened before that day is forgotten */
  forgetBefore(day: string): void;
}

/** 和 AI 一起回顧's reads and writes */
export interface ReviewChatStore {
  chat(day: string): ReviewChat | undefined;
  /** writes that day's conversation as it is now */
  put(day: string, chat: ReviewChat, now: number): void;
}
