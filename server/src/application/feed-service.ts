import {
  INBOX_LIMIT,
  type ArticleImportResult, type FeedListItem, type FeedRefreshResult, type FeedSubscribeResult, type HandledInboxState, type InboxItem,
  type InboxReadResult, type InboxSourceCount, type OpmlImportRow,
} from "@think/shared";
import { inInbox, skipHeld, unskipHeld, type Article } from "../domain/article";
import { SKIP_GRACE_MS, inboxCutoff, isFreshEntry, moveFeed, moveFeedTo, newFeed, renameFeed, type Feed } from "../domain/feed";
import { DomainError } from "../domain/errors";
import { REVIEW_SOURCE } from "../domain/daily-review";
import type { FeedGroupRepository, FeedRepository, InboxArticleRepository, InboxRepository, StoredInboxItem } from "../domain/repositories";
import type { FeedEntry, FeedReader } from "./feed-reader";
import { ImportError, pageAddress } from "./page-reader";
import type { ReadingService } from "./reading-service";
import type { UnitOfWork } from "./unit-of-work";

/**
 * Use cases of the RSS subscriptions and their inbox. Owner only, like the rest of the reading area. Fetching
 * throws ImportError (the same codes as saving a page, plus no_feed).
 */
export interface FeedService {
  /** by title, with how many entries wait in the inbox and how the last fetch went */
  list(): FeedListItem[];
  /** the feed at the address or the one its page announces; an address subscribed to before returns that one */
  subscribe(url: string): Promise<FeedSubscribeResult>;
  /**
   * renames it and/or moves it into a group (null: out of its group; a move leaves updatedAt be); undefined for a
   * missing subscription; throws DomainError("group_not_found") for a missing or deleted group
   */
  update(id: string, patch: { title?: string; groupId?: string | null }): Feed | undefined;
  /**
   * reads it from another address (a site's address leads to its feed's, like subscribing): the feed is read first
   * and a failed read throws ImportError, leaving it as it was; an address another subscription reads throws
   * DomainError("already_subscribed"). Its entries are kept by their guid, so those it had do not come in twice.
   * undefined for a missing subscription
   */
  changeUrl(id: string, url: string): Promise<Feed | undefined>;
  /** also drops its inbox; false when missing */
  unsubscribe(id: string): boolean;
  /** undefined for a missing subscription; a failed fetch is reported in `error`, never thrown */
  refresh(id: string): Promise<FeedRefreshResult | undefined>;
  /** every subscription, one after another, then the inbox is tidied; stops early once `stop` says so */
  refreshAll(opts?: { stop?: () => boolean }): Promise<FeedRefreshResult[]>;
  /**
   * the inbox's articles not put in 文件 within thirty days (translated or not), and those skipped, deleted for good;
   * one being translated or transcribed waits for the next round, and one something points at (a highlight, a
   * mention) is kept in 未分類 instead. How many were deleted
   */
  expireInbox(): number;
  /**
   * what waits, newest first: the subscriptions' entries (with their full text once fetched) and the articles sent in
   * (存網址, or under a name of their own). feedId: only that subscription's; source: only the articles sent in under
   * that name (null: 存網址)
   */
  inbox(opts?: { feedId?: string; source?: string | null }): InboxItem[];
  /** the side column's rows besides the subscriptions: 存網址 (always) and each name articles were sent under */
  sources(): InboxSourceCount[];
  /**
   * 閱讀: the entry's full text fetched as an article that stays in the inbox (see ReadingService.importArticle; when
   * the page cannot be read, the full text the feed carries is kept instead). An address kept in 文件 before: the entry
   * counts as kept, and that article is the one (inDocs). An inbox article's id: itself. Undefined for neither
   */
  readItem(id: string): Promise<InboxReadResult | undefined>;
  /**
   * as readItem, from the entry's page as the browser drew it (the clipper extension opened it: a YouTube video, with
   * its transcript); the server reads nothing itself. A page with nothing to keep leaves it as it was
   */
  clipItem(id: string, page: { title?: string; html: string }): Promise<InboxReadResult | undefined>;
  /**
   * kept in 文件 (a folder; null: 未分類): an entry or an inbox article. An entry without its full text is read first.
   * existing: it was in 文件 already. Undefined for neither; DomainError "folder_not_found"
   */
  keep(id: string, folderId: string | null): Promise<{ article: Article; existing: boolean } | undefined>;
  /** an inbox article as it is read there (an entry's id gives its article); undefined for none, or a skipped one */
  article(id: string): Article | undefined;
  /**
   * skipped: an entry, and the article it was fetched as (whose translation or transcript stops; deleted by the next
   * expiry run), or an article sent in. False for neither
   */
  skip(id: string): boolean;
  /** a skip undone, before the expiry ran: the entry and its article wait again as they were. False when not skipped */
  unskip(id: string): boolean;
  /**
   * kept or skipped, the latest dealt with first: entries (kept until thirty days after their feed stops listing them)
   * and articles sent in (a skipped one until thirty days after its skip, a kept one for thirty days). feedId: that
   * subscription's entries only; source: the articles sent under that name only (null: 存網址's)
   */
  handled(state: HandledInboxState, opts?: { feedId?: string; source?: string | null }): InboxItem[];
  /**
   * a skipped entry, or a skipped article sent in, back in the inbox with thirty days again (an entry's article too,
   * while it was not deleted); undefined for a missing one
   */
  restoreItem(id: string): "restored" | "not_skipped" | undefined;
  /** skips every entry the subscription has waiting; how many, or undefined for a missing subscription */
  skipFeed(feedId: string): number | undefined;
  /** more than OPML_MAX subscriptions throws too_large; a shutdown stops it between subscriptions */
  importOpml(xml: string): Promise<OpmlImportRow[]>;
}

/** each one is fetched in turn, up to ten seconds or so apiece, within one request */
const OPML_MAX = 200;

/** what keeps the page from being read, though not the feed's own text of it */
const PAGE_UNREADABLE = new Set<string>(["fetch_failed", "timeout", "too_large", "not_html", "no_content", "blocked_address"]);

const failure = (err: unknown) => (err instanceof ImportError ? err.code : "fetch_failed");

export function createFeedService(deps: {
  uow: UnitOfWork;
  feeds: FeedRepository;
  /** to check the group a subscription is moved into */
  groups: FeedGroupRepository;
  inbox: InboxRepository;
  reader: FeedReader;
  reading: ReadingService;
  /** the articles still in the inbox */
  held: InboxArticleRepository;
  /** an inbox article was skipped: what runs on it (a translation, a transcript) stops */
  letGo?: (articleId: string) => void;
  /** something runs on the article (a translation, a transcript): it does not expire under it */
  busy?: (articleId: string) => boolean;
  now: () => number;
  newId: () => string;
  /** the server is shutting down: long runs (refreshing everything, an OPML import) stop between subscriptions */
  stopping?: () => boolean;
}): FeedService {
  const { uow, feeds, inbox, reader, reading, held } = deps;
  const stopping = () => deps.stopping?.() ?? false;

  const bringIn = (feedId: string, entries: Parameters<InboxRepository["addEntries"]>[1], now: number) =>
    inbox.addEntries(feedId, entries, now, (e) => isFreshEntry(e, now), deps.newId);

  /** the entry as its feed has it now, read afresh (the inbox never keeps its text) */
  async function entryNow(item: StoredInboxItem): Promise<FeedEntry | undefined> {
    const feed = feeds.get(item.feedId);
    if (!feed) return undefined;
    const got = await reader.fetch(feed.url, {});
    return got.status === "changed" ? got.feed.items.find((e) => e.guid === item.guid) : undefined;
  }
  const entryContent = async (item: StoredInboxItem) => (await entryNow(item))?.content;

  /** the transcript a podcast feed links to, as the article keeps it; "" when it cannot be read */
  async function linkedTranscript(entry: FeedEntry | undefined): Promise<string> {
    if (!entry?.transcript) return "";
    try {
      return await reader.readTranscript(entry.transcript.url, entry.transcript.type);
    } catch {
      return "";
    }
  }

  /** a podcast episode is saved from its feed (its notes, its transcript, its audio): its page is the podcast's site */
  async function saveEpisode(item: StoredInboxItem & { audioUrl: string }) {
    const entry = await entryNow(item).catch(() => undefined);
    return reading.saveEpisode({
      url: item.url, title: item.title, audioUrl: entry?.audio?.url ?? item.audioUrl,
      ...(entry?.content ? { notesHtml: entry.content } : {}), transcript: await linkedTranscript(entry), inbox: {},
    });
  }

  async function saveEntry(item: StoredInboxItem) {
    try {
      return await reading.importArticle(item.url, undefined, {});
    } catch (err) {
      if (!(err instanceof ImportError) || !PAGE_UNREADABLE.has(err.code)) throw err;
      const html = await entryContent(item).catch(() => undefined);
      if (!html) throw err;
      // the page's error is the one to tell, should the feed's text not do either
      return reading.clipArticle({ url: item.url, title: item.title, html, selection: true, inbox: {} })
        .catch((clipErr) => { throw clipErr instanceof ImportError ? err : clipErr; });
    }
  }

  /** the entry's article as it came to be: attached while in the inbox, or the entry kept with one already in 文件 */
  function settle(id: string, result: ArticleImportResult): InboxReadResult {
    const { article } = result;
    const inDocs = !inInbox(article);
    uow.run(() => {
      if (inDocs) inbox.setState(id, "saved", deps.now(), article.id);
      else inbox.attachArticle(id, article.id, deps.now());
    });
    return { article: { id: article.id, title: article.title }, inDocs };
  }

  /** the entry's article, if it has one still there (in the inbox, or kept in 文件) */
  const articleOf = (item: StoredInboxItem) =>
    item.articleId ? held.get(item.articleId) ?? reading.getArticle(item.articleId) : undefined;

  /** an entry and its article skipped or brought back together */
  function setSkipped(item: StoredInboxItem | undefined, article: Article | undefined, skipped: boolean) {
    const now = deps.now();
    uow.run(() => {
      if (item) inbox.setState(item.id, skipped ? "skipped" : "new", now);
      if (article && inInbox(article)) held.save(skipped ? skipHeld(article, now) : unskipHeld(article));
    });
    if (skipped && article) deps.letGo?.(article.id);
  }

  async function readItem(id: string): Promise<InboxReadResult | undefined> {
    const item = inbox.get(id);
    if (!item) {
      const article = held.get(id);
      return article && { article: { id: article.id, title: article.title }, inDocs: false };
    }
    const had = articleOf(item);
    if (had) return settle(id, { existing: true, article: had });
    const article = item.audioUrl ? await saveEpisode({ ...item, audioUrl: item.audioUrl }) : await saveEntry(item);
    return settle(id, article);
  }

  /** an inbox article kept in 文件, and every entry fetched as it counted as kept */
  function keepHeld(articleId: string, folderId: string | null) {
    return uow.run(() => {
      const article = reading.keepArticle(articleId, folderId);
      if (!article) return undefined;
      for (const entry of inbox.entriesOf(articleId)) inbox.setState(entry.id, "saved", deps.now(), articleId);
      return { article, existing: false };
    });
  }

  /** an article sent in, as the inbox lists it (its full text is itself) */
  const sentItem = (a: Omit<Article, "body">): InboxItem => ({
    id: a.id, origin: "saved", ...(a.inboxSource ? { source: a.inboxSource } : {}), url: a.sourceUrl ?? "", title: a.title,
    summary: a.summary ?? "", fetchedAt: a.inboxSince ?? a.createdAt,
    ...(a.inboxSince !== undefined ? {
      article: {
        id: a.id, title: a.title, inboxSince: a.inboxSince, ...(a.translatedAt !== undefined ? { translatedAt: a.translatedAt } : {}),
        ...(a.format ? { format: a.format } : {}), ...(a.audioUrl ? { audio: true as const } : {}), updatedAt: a.updatedAt,
      },
    } : {}),
  });

  async function refresh(feed: Feed): Promise<FeedRefreshResult> {
    const now = deps.now();
    try {
      const { etag, lastModified } = inbox.fetchState(feed.id);
      const got = await reader.fetch(feed.url, { ...(etag ? { etag } : {}), ...(lastModified ? { lastModified } : {}) });
      if (!feeds.get(feed.id)) return { feedId: feed.id, added: 0 };
      if (got.status === "unchanged") {
        uow.run(() => {
          inbox.recordFetch(feed.id, { fetchedAt: now });
          inbox.touchEntries(feed.id, now);
        });
        return { feedId: feed.id, added: 0 };
      }
      const added = uow.run(() => {
        inbox.recordFetch(feed.id, { fetchedAt: now, version: { etag: got.etag, lastModified: got.lastModified } });
        return bringIn(feed.id, got.feed.items, now);
      });
      return { feedId: feed.id, added };
    } catch (err) {
      const error = failure(err);
      // entries are kept as seen while the feed cannot be read, so a site that is down for a while brings back nothing skipped
      if (feeds.get(feed.id)) uow.run(() => {
        inbox.recordFetch(feed.id, { fetchedAt: now, error });
        inbox.touchEntries(feed.id, now);
      });
      return { feedId: feed.id, added: 0, error };
    }
  }

  async function subscribe(url: string, title?: string): Promise<FeedSubscribeResult> {
    const address = pageAddress(url);
    if (!address || address.length > 2000) throw new ImportError("invalid_url");
    const known = feeds.findByUrl(address);
    if (known) return { existing: true, feed: known };
    const found = await reader.discover(address);
    const now = deps.now();
    return uow.run(() => {
      // a site's address leads to its feed's, which may be subscribed to already
      const same = feeds.findByUrl(found.url);
      if (same) return { existing: true, feed: same };
      const feed = newFeed(deps.newId(), { url: found.url, title: title || found.feed.title, siteUrl: found.feed.siteUrl }, now);
      feeds.add(feed);
      inbox.recordFetch(feed.id, { fetchedAt: now, version: { etag: found.etag, lastModified: found.lastModified } });
      bringIn(feed.id, found.feed.items, now);
      return { existing: false, feed };
    });
  }

  return {
    list() {
      const unread = inbox.unreadCounts(inboxCutoff(deps.now()));
      return feeds.list().map((f) => {
        const s = inbox.fetchState(f.id);
        return {
          ...f, unread: unread.get(f.id) ?? 0,
          ...(s.fetchedAt !== undefined ? { fetchedAt: s.fetchedAt } : {}), ...(s.lastError ? { lastError: s.lastError } : {}),
        };
      });
    },

    subscribe: (url) => subscribe(url),

    update(id, patch) {
      const now = deps.now();
      return uow.run(() => {
        const feed = feeds.get(id);
        if (!feed) return undefined;
        if (patch.groupId && !deps.groups.exists(patch.groupId)) throw new DomainError("group_not_found");
        let next = patch.title === undefined ? feed : renameFeed(feed, patch.title, now);
        if (patch.groupId !== undefined && patch.groupId !== (feed.groupId ?? null)) next = moveFeed(next, patch.groupId);
        if (next !== feed) feeds.save(next);
        return next;
      });
    },

    async changeUrl(id, url) {
      const feed = feeds.get(id);
      if (!feed) return undefined;
      const address = pageAddress(url);
      if (!address || address.length > 2000) throw new ImportError("invalid_url");
      if (address === feed.url) return feed;
      const taken = (at: string) => { const other = feeds.findByUrl(at); return other && other.id !== id; };
      if (taken(address)) throw new DomainError("already_subscribed");
      const found = await reader.discover(address);
      const now = deps.now();
      return uow.run(() => {
        const current = feeds.get(id);
        if (!current) return undefined;
        if (taken(found.url)) throw new DomainError("already_subscribed");
        const next = moveFeedTo(current, { url: found.url, ...(found.feed.siteUrl ? { siteUrl: found.feed.siteUrl } : {}) }, now);
        if (next !== current) feeds.save(next);
        inbox.recordFetch(id, { fetchedAt: now, version: { etag: found.etag, lastModified: found.lastModified } });
        bringIn(id, found.feed.items, now);
        return next;
      });
    },

    unsubscribe(id) {
      const now = deps.now();
      return uow.run(() => {
        const feed = feeds.get(id);
        if (!feed) return false;
        // what was fetched stays in the inbox for its own thirty days, under the subscription's name
        for (const articleId of inbox.heldArticlesOf(id)) {
          const article = held.get(articleId);
          if (article) held.save({ ...article, inboxSource: feed.title });
        }
        if (!feeds.remove(id, now)) return false;
        inbox.removeForFeed(id);
        return true;
      });
    },

    async refresh(id) {
      const feed = feeds.get(id);
      return feed && refresh(feed);
    },

    async refreshAll(opts = {}) {
      const results: FeedRefreshResult[] = [];
      for (const feed of feeds.list()) {
        if (opts.stop?.() || stopping()) return results;
        results.push(await refresh(feed));
      }
      inbox.prune(inboxCutoff(deps.now()));
      this.expireInbox();
      return results;
    },

    expireInbox() {
      let deleted = 0;
      for (const id of held.expired(inboxCutoff(deps.now()), deps.now() - SKIP_GRACE_MS)) {
        if (deps.busy?.(id)) continue;
        uow.run(() => {
          if (!held.get(id)) return;
          if (held.pointedAt(id)) {
            keepHeld(id, null);
            return;
          }
          held.remove(id);
          deleted++;
        });
      }
      return deleted;
    },

    inbox(opts = {}) {
      const { feedId, source } = opts;
      const entries = source !== undefined ? [] : inbox.inbox({ since: inboxCutoff(deps.now()), ...(feedId ? { feedId } : {}) });
      const sent: InboxItem[] = feedId ? [] : held.sentIn({ source }).map(sentItem);
      const when = (i: InboxItem) => i.origin === "feed" ? i.publishedAt ?? i.fetchedAt : i.fetchedAt;
      return [...entries, ...sent].sort((a, b) => when(b) - when(a)).slice(0, INBOX_LIMIT);
    },

    sources() {
      const counts = held.sentInCounts();
      const all = counts.some((c) => c.source === null) ? counts : [{ source: null, unread: 0 }, ...counts];
      // 每日回顧 first, above 存網址 (2026-12-16, Paul)
      return [...all.filter((c) => c.source === REVIEW_SOURCE), ...all.filter((c) => c.source !== REVIEW_SOURCE)];
    },

    readItem,

    async clipItem(id, page) {
      const item = inbox.get(id);
      if (!item) return undefined;
      const had = articleOf(item);
      if (had) return settle(id, { existing: true, article: had });
      return settle(id, await reading.clipArticle({ url: item.url, title: page.title ?? item.title, html: page.html, selection: false, inbox: {} }));
    },

    async keep(id, folderId) {
      if (folderId && !reading.folders().some((f) => f.id === folderId)) throw new DomainError("folder_not_found");
      const item = inbox.get(id);
      if (item) {
        const read = await readItem(id);
        if (!read) return undefined;
        if (read.inDocs) {
          const article = reading.getArticle(read.article.id);
          return article && { article, existing: true };
        }
        return keepHeld(read.article.id, folderId);
      }
      if (!held.get(id)) return undefined;
      return keepHeld(id, folderId);
    },

    article(id) {
      const direct = held.get(id);
      const article = direct ?? (() => { const item = inbox.get(id); return item?.articleId ? held.get(item.articleId) : undefined; })();
      if (!article || article.inboxSkippedAt !== undefined) return undefined;
      // one fetched from an entry is from its subscription
      const from = article.inboxSource ?? inbox.entriesOf(article.id)[0]?.feedTitle;
      return from ? { ...article, inboxSource: from } : article;
    },

    skip(id) {
      const item = inbox.get(id);
      if (item) {
        const article = articleOf(item);
        setSkipped(item, article && inInbox(article) ? article : undefined, true);
        return true;
      }
      const article = held.get(id);
      if (!article) return false;
      // an article sent in, or one whose entry is gone: its entries (if any) go with it
      for (const entry of inbox.entriesOf(id)) inbox.setState(entry.id, "skipped", deps.now());
      setSkipped(undefined, article, true);
      return true;
    },

    unskip(id) {
      const item = inbox.get(id);
      if (item) {
        if (item.state !== "skipped") return false;
        const article = item.articleId ? held.get(item.articleId) : undefined;
        setSkipped(item, article, false);
        return true;
      }
      const article = held.get(id);
      if (!article || article.inboxSkippedAt === undefined) return false;
      setSkipped(undefined, article, false);
      for (const entry of inbox.entriesOf(id)) if (entry.state === "skipped") inbox.setState(entry.id, "new", deps.now());
      return true;
    },

    handled(state, opts = {}) {
      const { feedId, source } = opts;
      const entries = source !== undefined ? [] : inbox.handled({ state, ...(feedId ? { feedId } : {}) });
      const sent: InboxItem[] = feedId ? [] : held.handled({ state, source, since: inboxCutoff(deps.now()) }).map((a) => ({
        ...sentItem(a), handledAt: a.handledAt,
        ...(state === "saved" ? (a.gone ? { articleGone: true as const } : { articleId: a.id }) : {}),
      }));
      if (entries.length === 0 || sent.length === 0) return entries.length ? entries : sent;
      return [...entries, ...sent].sort((a, b) => (b.handledAt ?? b.fetchedAt) - (a.handledAt ?? a.fetchedAt)).slice(0, INBOX_LIMIT);
    },

    restoreItem(id) {
      const item = inbox.get(id);
      const now = deps.now();
      if (!item) {
        // an article sent in: back with thirty days from now, as 移回收件匣 brings back an entry
        const article = held.get(id);
        if (!article) return undefined;
        if (article.inboxSkippedAt === undefined) return "not_skipped";
        uow.run(() => {
          held.save(unskipHeld(article, now));
          for (const entry of inbox.entriesOf(id)) if (entry.state === "skipped") inbox.setState(entry.id, "new", now);
        });
        return "restored";
      }
      return uow.run(() => {
        if (!inbox.restore(id, now)) return "not_skipped";
        // its article, if the expiry has not deleted it yet, comes back with it: thirty days again for both
        const article = item.articleId ? held.get(item.articleId) : undefined;
        if (article) held.save(unskipHeld(article, now));
        return "restored";
      });
    },

    skipFeed(feedId) {
      if (!feeds.get(feedId)) return undefined;
      // the entries whose full text was fetched are skipped one by one, never all at once
      return inbox.skipAll(feedId, deps.now());
    },

    async importOpml(xml) {
      const rows: OpmlImportRow[] = [];
      const entries = await reader.parseOpml(xml);
      if (entries.length > OPML_MAX) throw new ImportError("too_large", `${entries.length} subscriptions`);
      for (const { url, title } of entries) {
        if (stopping()) break;
        try {
          const { existing, feed } = await subscribe(url, title);
          rows.push({ url, title: title || feed.title, status: existing ? "existing" : "added", feedId: feed.id });
        } catch (err) {
          rows.push({ url, title, status: "failed", error: failure(err) });
        }
      }
      return rows;
    },
  };
}
