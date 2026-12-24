import type { TranscriptType } from "../domain/feed";
import type { FeedContent } from "../domain/feed";

export type { FeedContent, FeedEntry } from "../domain/feed";

/** the version a feed was read at, for asking only for something newer next time */
export interface FeedVersion { etag?: string; lastModified?: string }

type FeedFetch =
  | ({ status: "changed"; feed: FeedContent } & FeedVersion)
  | { status: "unchanged" };

/** reads RSS and Atom feeds off the public internet; throws ImportError (no_feed: nothing there reads as a feed) */
export interface FeedReader {
  /** the feed at the address, or the first one a web page there announces; url: the feed's own address */
  discover(url: string): Promise<{ url: string; feed: FeedContent } & FeedVersion>;
  fetch(url: string, since: FeedVersion): Promise<FeedFetch>;
  /**
   * a transcript a podcast feed links to (WebVTT, SRT or JSON), as the article keeps it (domain/transcript.ts): its
   * Transcript section, or "" when nothing in it reads as said
   */
  readTranscript(url: string, type: TranscriptType): Promise<string>;
  /** the subscriptions an OPML file lists, each address once */
  parseOpml(xml: string): Promise<{ url: string; title: string }[]>;
}
