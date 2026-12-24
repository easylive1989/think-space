// Writes trial-feeds.json, the trial's fixed RSS (src/feeds.ts): each deploy runs it (scripts/deploy.sh, npx tsx), in Node,
// with the server's own fetching and parsing (safe-fetch.ts, feed-parse.ts) and its clipper (clip.ts) writing each
// entry's article beforehand, so the trial itself never fetches a feed or a page.
//   npx tsx trial/scripts/feeds-file.ts <out.json> [<the file it replaces>]
// Only the listed feeds are read; one that cannot be read keeps its entries from the file it replaces.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { FeedContent, FeedEntry } from "../../server/src/domain/feed";
import { TRIAL_FEEDS, TRIAL_FEED_ITEMS, type TrialFeed, type TrialFeedSource, type TrialFeeds } from "../src/feeds";

/** an entry's article past this many characters is its summary and a link instead (the file stays small) */
export const ARTICLE_MAX = 20_000;

export interface FeedsFileDeps {
  sources?: readonly TrialFeedSource[];
  /** reads and parses a feed off the internet */
  read(url: string): Promise<FeedContent>;
  /** an entry's article as markdown: its text, or its summary and a link */
  article(entry: FeedEntry, feed: TrialFeedSource): Promise<string>;
  previous?: TrialFeeds;
  now(): number;
}

export async function buildFeedsFile(deps: FeedsFileDeps): Promise<TrialFeeds> {
  const sources = deps.sources ?? TRIAL_FEEDS;
  const now = deps.now();
  const feeds: TrialFeed[] = [];
  for (const source of sources) {
    const before = deps.previous?.feeds.find((f) => f.url === source.url);
    try {
      const content = await deps.read(source.url);
      const newest = [...content.items]
        .sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))
        .slice(0, TRIAL_FEED_ITEMS);
      const items = [];
      for (const entry of newest) {
        const { content: _text, audio: _audio, durationSec: _duration, transcript: _transcript, ...kept } = entry;
        items.push({ ...kept, article: await deps.article(entry, source) });
      }
      feeds.push({ url: source.url, title: source.title, ...(content.siteUrl ? { siteUrl: content.siteUrl } : {}), items, fetchedAt: now });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      feeds.push(before ? { ...before, title: source.title, error } : { url: source.url, title: source.title, items: [], error });
    }
  }
  return { version: new Date(now).toISOString(), feeds };
}

/** the file it replaces, when it is one: a missing file on Pages is the page itself (HTML, status 200) */
export function readPrevious(text: string): TrialFeeds | undefined {
  let file: unknown;
  try { file = JSON.parse(text); } catch { return undefined; }
  if (!file || typeof file !== "object") return undefined;
  const { version, feeds } = file as Partial<TrialFeeds>;
  if (typeof version !== "string" || !Array.isArray(feeds)) return undefined;
  const fits = feeds.every((f) => f && typeof f === "object" && typeof f.url === "string" && typeof f.title === "string" && Array.isArray(f.items));
  return fits ? (file as TrialFeeds) : undefined;
}

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** the server's: a feed's text kept as the web clipper keeps a selection, with the feed named first as a credit */
export async function serverDeps(): Promise<Pick<FeedsFileDeps, "read" | "article">> {
  const { fetchText } = await import("../../server/src/infrastructure/web/safe-fetch");
  const { parseFeed } = await import("../../server/src/infrastructure/web/feed-parse");
  const { clipSelection } = await import("../../server/src/infrastructure/web/clip");
  const summaryOf = (entry: FeedEntry) =>
    clipSelection(`<p>${escapeHtml(entry.summary || entry.title)}</p><p><a href="${escapeHtml(entry.url)}">閱讀原文</a></p>`, entry.url);
  return {
    async read(url) {
      const res = await fetchText(url, { types: ["xml", "rss", "atom", "text/plain"], accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5" });
      const feed = parseFeed(res.text, res.url);
      if (!feed) throw new Error(`${url}: not a feed`);
      return feed;
    },
    async article(entry, feed) {
      let text = entry.content ? await clipSelection(entry.content, entry.url).catch(() => "") : "";
      if (!text.trim() || text.length > ARTICLE_MAX) text = await summaryOf(entry).catch(() => `${entry.url}\n`);
      return `*${feed.title.replace(/[*_\\[\]]/g, "\\$&")}*\n\n${text}`;
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [out, previousPath] = process.argv.slice(2);
  if (!out) throw new Error("usage: feeds-file.ts <out.json> [<previous.json>]");
  const previous = previousPath ? readPrevious(await readFile(previousPath, "utf8").catch(() => "")) : undefined;
  const file = await buildFeedsFile({ ...(await serverDeps()), ...(previous ? { previous } : {}), now: Date.now });
  await writeFile(out, `${JSON.stringify(file)}\n`);
  for (const f of file.feeds) console.log(`${f.title}: ${f.items.length} entries${f.error ? ` (kept from before: ${f.error})` : ""}`);
}
