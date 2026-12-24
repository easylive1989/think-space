import type { FeedReader, FeedVersion } from "../../application/feed-reader";
import { ImportError, pageAddress } from "../../application/page-reader";
import { inWorker } from "./parse-worker";
import { fetchText, type FetchedText } from "./safe-fetch";

/** feeds come as every kind of XML, now and then as text; a web page is read for the feeds it announces */
const TYPES = ["xml", "rss", "atom", "html", "text/plain"];
const ACCEPT = "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.8, */*;q=0.5";
const MAX_LINKS = 3;
/** transcripts come under their own types, and now and then as plain text or bytes */
const TRANSCRIPT_TYPES = ["vtt", "srt", "subrip", "json", "text/plain", "octet-stream"];
const TRANSCRIPT_ACCEPT = "application/json, text/vtt, application/x-subrip, */*;q=0.5";

/** reads feeds off the internet (allowPrivate: also this machine and its network, for tests only) */
export function createWebFeedReader(opts: { allowPrivate?: boolean } = {}): FeedReader {
  const get = async (url: string, since: FeedVersion = {}) => {
    const address = pageAddress(url);
    if (!address) throw new ImportError("invalid_url");
    const headers: Record<string, string> = {};
    if (since.etag) headers["if-none-match"] = since.etag;
    if (since.lastModified) headers["if-modified-since"] = since.lastModified;
    try {
      return await fetchText(address, { allowPrivate: opts.allowPrivate, types: TYPES, accept: ACCEPT, headers });
    } catch (err) {
      throw err instanceof ImportError && err.code === "not_html" ? new ImportError("no_feed", err.message) : err;
    }
  };
  const version = (res: FetchedText): FeedVersion => ({
    ...(res.etag ? { etag: res.etag } : {}), ...(res.lastModified ? { lastModified: res.lastModified } : {}),
  });

  return {
    async discover(url) {
      const res = await get(url);
      const feed = await inWorker("feed", [res.text, res.url]);
      if (feed) return { url: res.url, feed, ...version(res) };
      for (const link of (await inWorker("feedLinks", [res.text, res.url])).slice(0, MAX_LINKS)) {
        try {
          const announced = await get(link);
          const found = await inWorker("feed", [announced.text, announced.url]);
          if (found) return { url: announced.url, feed: found, ...version(announced) };
        } catch { /* the next one may do */ }
      }
      throw new ImportError("no_feed");
    },

    async fetch(url, since) {
      const res = await get(url, since);
      if (res.status === 304) return { status: "unchanged" };
      const feed = await inWorker("feed", [res.text, res.url]);
      if (!feed) throw new ImportError("no_feed");
      return { status: "changed", feed, ...version(res) };
    },

    async readTranscript(url, type) {
      const address = pageAddress(url);
      if (!address) throw new ImportError("invalid_url");
      // word by word JSON runs large; taken apart in the worker, as feeds are
      const { text } = await fetchText(address, { allowPrivate: opts.allowPrivate, types: TRANSCRIPT_TYPES, accept: TRANSCRIPT_ACCEPT, maxBytes: 8 * 1024 * 1024 });
      return inWorker("transcript", [text, type]);
    },

    parseOpml: (xml) => inWorker("opml", [xml]),
  };
}
