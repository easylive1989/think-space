import { INBOX_DAYS, type FeedRecord } from "@think/shared";

/**
 * The Feed aggregate: one RSS or Atom subscription and what it brings in (the inbox).
 */
export type Feed = FeedRecord;

/** one entry of a feed as read */
export interface FeedEntry {
  /** unique within its feed: the guid or id, else the link */
  guid: string;
  url: string;
  title: string;
  /** plain text, short */
  summary: string;
  /** the entry's full text as HTML, when the feed carries it; never kept, only read when the page cannot be */
  content?: string;
  publishedAt?: number;
  /** a podcast episode's audio (its first audio enclosure) */
  audio?: EntryAudio;
  /** how long the episode runs, in seconds (itunes:duration) */
  durationSec?: number;
  /** the transcript the feed links to (podcast:transcript), in a kind that has times */
  transcript?: EntryTranscript;
  /** the entry's picture, shown in the inbox (http(s); loaded from where the feed keeps it, never downloaded) */
  image?: string;
}

export interface EntryAudio { url: string; type?: string; bytes?: number }

/** the transcript kinds read, best first: they carry times (HTML and plain text do not) */
export const TRANSCRIPT_TYPES = ["application/json", "text/vtt", "application/x-subrip", "application/srt"] as const;
export type TranscriptType = (typeof TRANSCRIPT_TYPES)[number];
export interface EntryTranscript { url: string; type: TranscriptType }

export interface FeedContent {
  title: string;
  siteUrl?: string;
  items: FeedEntry[];
}

const TITLE_MAX = 200;
const day = 86_400_000;

/** how long a new entry waits in the inbox to be saved or skipped (shared: the inbox says so) */
export { INBOX_DAYS };
export const inboxCutoff = (now: number) => now - INBOX_DAYS * day;
/** a skipped article waits this long before it is deleted, so that 復原 brings it back as it was */
export const SKIP_GRACE_MS = 60 * 60 * 1000;

/** an entry published before the inbox window is not brought in; one without a date is */
export const isFreshEntry = (entry: { publishedAt?: number }, now: number) =>
  entry.publishedAt === undefined || entry.publishedAt >= inboxCutoff(now);

const clip = (title: string) => Array.from(title.trim()).slice(0, TITLE_MAX).join("");

export function newFeed(id: string, read: { url: string; title: string; siteUrl?: string }, now: number): Feed {
  return {
    id, url: read.url, title: clip(read.title) || new URL(read.url).hostname,
    ...(read.siteUrl ? { siteUrl: read.siteUrl } : {}), createdAt: now, updatedAt: now,
  };
}

export const renameFeed = (feed: Feed, title: string, now: number): Feed =>
  clip(title) && clip(title) !== feed.title ? { ...feed, title: clip(title), updatedAt: now } : feed;

/** read from another address (the site moved its feed); everything else it is stays, its inbox too */
export function moveFeedTo(feed: Feed, read: { url: string; siteUrl?: string }, now: number): Feed {
  if (read.url === feed.url && read.siteUrl === feed.siteUrl) return feed;
  const { siteUrl: _, ...rest } = feed;
  return { ...rest, url: read.url, ...(read.siteUrl ? { siteUrl: read.siteUrl } : {}), updatedAt: now };
}

/** into a group, or out of its group (null); like a space's group move, it leaves updatedAt be */
export function moveFeed(feed: Feed, groupId: string | null): Feed {
  const { groupId: _, ...rest } = feed;
  return groupId ? { ...rest, groupId } : rest;
}
