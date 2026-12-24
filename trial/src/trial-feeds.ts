/**
 * The trial's fixed RSS (feeds.ts): a FeedReader that reads trial-feeds.json and knows only the listed feeds, a
 * PageReader that never reaches a page (so 儲存 goes to the feed's own text, FeedService's saveEntry), and a
 * PageClipper that gives the article written beforehand for that entry. The server's FeedService runs on them as is.
 */
import type { FeedReader } from "../../server/src/application/feed-reader";
import { ImportError, pageAddress, type PageClipper, type PageReader } from "../../server/src/application/page-reader";
import type { FeedEntry } from "../../server/src/domain/feed";
import { TRIAL_FEEDS, TRIAL_FEEDS_PATH, type TrialFeeds } from "./feeds";

/** what FeedService takes as an entry's own text: there is one (its article, which the clipper gives by address) */
const HAS_ARTICLE = "<p>trial</p>";

/** how long a look at the inbox waits for trial-feeds.json (requests are answered one at a time meanwhile) */
export const FEEDS_FILE_WAIT_MS = 15_000;

/** reads trial-feeds.json off the trial's own site; a failed read is no feeds (the next look tries again) */
export function siteFeeds(fetchFile: typeof fetch = (input, init) => fetch(input, init)): () => Promise<TrialFeeds> {
  return async () => {
    const res = await fetchFile(TRIAL_FEEDS_PATH, { cache: "no-cache", signal: AbortSignal.timeout(FEEDS_FILE_WAIT_MS) });
    if (!res.ok) throw new ImportError("fetch_failed", `${TRIAL_FEEDS_PATH}: ${res.status}`);
    const file = (await res.json()) as Partial<TrialFeeds> | null;
    if (typeof file?.version !== "string" || !Array.isArray(file.feeds)) throw new ImportError("fetch_failed", `${TRIAL_FEEDS_PATH}: not the file`);
    return file as TrialFeeds;
  };
}

const listed = (url: string) => TRIAL_FEEDS.some((f) => f.url === url);

export function createTrialFeedReader(load: () => Promise<TrialFeeds>): FeedReader {
  const read = async (url: string) => {
    if (!listed(url)) throw new ImportError("no_feed");
    const file = await load();
    const feed = file.feeds.find((f) => f.url === url);
    if (!feed?.fetchedAt) throw new ImportError("fetch_failed");
    const items: FeedEntry[] = feed.items.map(({ article, ...entry }) => ({ ...entry, ...(article ? { content: HAS_ARTICLE } : {}) }));
    return { file, feed: { title: feed.title, ...(feed.siteUrl ? { siteUrl: feed.siteUrl } : {}), items } };
  };
  return {
    async discover(url) {
      const { file, feed } = await read(url);
      return { url, feed, etag: file.version };
    },
    async fetch(url, since) {
      const { file, feed } = await read(url);
      if (since.etag === file.version) return { status: "unchanged" };
      return { status: "changed", feed, etag: file.version };
    },
    readTranscript: async () => { throw new ImportError("fetch_failed"); },
    parseOpml: async () => { throw new ImportError("no_feed"); },
  };
}

/** the file read at most once in `ms`: a look at the inbox reads it for every feed */
export function readNowAndThen(load: () => Promise<TrialFeeds>, now: () => number, ms = 30_000): () => Promise<TrialFeeds> {
  let kept: { at: number; file: Promise<TrialFeeds> } | undefined;
  return () => {
    if (!kept || now() - kept.at >= ms) {
      const file = load();
      kept = { at: now(), file };
      // a failed read is not kept
      file.catch(() => { if (kept?.file === file) kept = undefined; });
    }
    return kept.file;
  };
}

/** no page is reached from the trial */
export const trialPageReader: PageReader = {
  read: async () => { throw new ImportError("fetch_failed"); },
};

/** the article written beforehand for the entry at this address */
export function createTrialPageClipper(load: () => Promise<TrialFeeds>): PageClipper {
  return {
    async clip({ url }) {
      const file = await load();
      for (const feed of file.feeds) {
        const entry = feed.items.find((e) => pageAddress(e.url) === pageAddress(url));
        if (entry?.article) return { title: "", markdown: entry.article };
      }
      throw new ImportError("no_content");
    },
  };
}
