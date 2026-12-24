/**
 * The trial's fixed subscriptions (docs/superpowers/specs/2026-11-19-trial-design.md, 第 3 節; Paul chose these 6 on
 * 2026-11-19): a visitor cannot add, remove or change any. Their entries come from trial-feeds.json, a static file the
 * deploy writes (scripts/deploy.sh, by hand) with scripts/feeds-file.ts, each entry's article already written as markdown, so nothing in
 * the trial fetches a feed or a page, and nothing in it can be used to fetch anything else.
 */
import type { FeedEntry } from "../../server/src/domain/feed";

export interface TrialFeedSource {
  url: string;
  title: string;
}

/** whose licences allow keeping their text here, or whose entries are a title and a link */
export const TRIAL_FEEDS: readonly TrialFeedSource[] = [
  { url: "https://www.twreporter.org/a/rss2.xml", title: "報導者" },
  { url: "https://zht.globalvoices.org/feed/", title: "全球之聲 繁體中文版" },
  { url: "https://www.ruanyifeng.com/blog/atom.xml", title: "阮一峰的網路日誌" },
  { url: "https://ourworldindata.org/atom.xml", title: "Our World in Data" },
  { url: "https://www.nasa.gov/feeds/iotd-feed/", title: "NASA Image of the Day" },
  { url: "https://xkcd.com/atom.xml", title: "xkcd" },
];

/** each feed keeps its newest this many */
export const TRIAL_FEED_ITEMS = 20;

/** an entry as the trial has it: no podcast parts, and the article it saves as (markdown, its credit line first) */
export type TrialEntry = Omit<FeedEntry, "content" | "audio" | "durationSec" | "transcript"> & { article: string };

export interface TrialFeed {
  url: string;
  title: string;
  siteUrl?: string;
  items: TrialEntry[];
  /** when it was last read; absent when it never could be */
  fetchedAt?: number;
  /** why the last read failed (its entries are the ones from before) */
  error?: string;
}

/** trial-feeds.json */
export interface TrialFeeds {
  /** names this file: a new one brings its entries in */
  version: string;
  feeds: TrialFeed[];
}

/** where the page's site keeps it */
export const TRIAL_FEEDS_PATH = "/trial-feeds.json";
