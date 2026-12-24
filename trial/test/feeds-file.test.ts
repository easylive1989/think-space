import { describe, it, expect } from "vitest";
import { buildFeedsFile, readPrevious } from "../scripts/feeds-file";
import { TRIAL_FEEDS, TRIAL_FEED_ITEMS, type TrialFeeds } from "../src/feeds";
import type { FeedContent, FeedEntry } from "../../server/src/domain/feed";

const NOW = Date.UTC(2026, 10, 19);
const entries = (feed: string, n: number): FeedEntry[] => Array.from({ length: n }, (_, i) => ({
  guid: `${feed}-${i}`, url: `https://${feed}.example/${i}`, title: `${feed} ${i}`, summary: "摘要",
  publishedAt: NOW - i * 3_600_000, content: `<p>${feed} ${i} 的全文</p>`, audio: { url: "https://x.example/a.mp3" },
}));

describe("trial-feeds.json (written at each deploy)", () => {
  it("reads the listed feeds only, keeps the newest of each, and writes each entry's article", async () => {
    const asked: string[] = [];
    const file = await buildFeedsFile({
      read: async (url): Promise<FeedContent> => { asked.push(url); return { title: "原本的名稱", siteUrl: "https://site.example", items: entries(url.length.toString(), 30) }; },
      article: async (entry, feed) => `*${feed.title}*\n\n${entry.title}`,
      now: () => NOW,
    });
    expect(asked).toEqual(TRIAL_FEEDS.map((f) => f.url));
    expect(file.version).toBe(new Date(NOW).toISOString());
    expect(file.feeds.map((f) => f.title)).toEqual(TRIAL_FEEDS.map((f) => f.title));
    const first = file.feeds[0]!;
    expect(first.items).toHaveLength(TRIAL_FEED_ITEMS);
    expect(first.items[0]).toMatchObject({ title: expect.stringMatching(/ 0$/), article: `*${first.title}*\n\n${first.items[0]!.title}` });
    expect(first.items.every((e) => !("content" in e) && !("audio" in e))).toBe(true);
    expect(first).toMatchObject({ siteUrl: "https://site.example", fetchedAt: NOW });
  });

  it("keeps the entries from before of a feed that cannot be read, and the others go on", async () => {
    const [broken, ...rest] = TRIAL_FEEDS;
    const previous: TrialFeeds = {
      version: "before",
      feeds: [{ url: broken!.url, title: broken!.title, fetchedAt: NOW - 86_400_000, items: [{ guid: "old", url: "https://old.example", title: "昨天的", summary: "", article: "昨天的全文" }] }],
    };
    const file = await buildFeedsFile({
      previous,
      read: async (url) => { if (url === broken!.url) throw new Error("timeout"); return { title: "t", items: entries("ok", 2) }; },
      article: async (entry) => entry.title,
      now: () => NOW,
    });
    expect(file.feeds[0]).toEqual({ ...previous.feeds[0], error: "timeout" });
    expect(file.feeds.slice(1).map((f) => [f.url, f.items.length, f.fetchedAt])).toEqual(rest.map((f) => [f.url, 2, NOW]));
  });

  it("has an empty feed, not a missing one, when it never could be read", async () => {
    const file = await buildFeedsFile({
      read: async () => { throw new Error("fetch_failed"); }, article: async () => "", now: () => NOW,
    });
    expect(file.feeds.every((f) => f.items.length === 0 && f.error === "fetch_failed" && f.fetchedAt === undefined)).toBe(true);
  });
});

describe("the file it replaces", () => {
  it("is read when it is one, and is none when it is not (Pages answers a missing file with the page)", () => {
    const file: TrialFeeds = { version: "v", feeds: [{ url: "u", title: "t", items: [] }] };
    expect(readPrevious(JSON.stringify(file))).toEqual(file);
    expect(readPrevious("<!doctype html><html></html>")).toBeUndefined();
    expect(readPrevious("")).toBeUndefined();
    expect(readPrevious("null")).toBeUndefined();
    expect(readPrevious(JSON.stringify({ version: "v" }))).toBeUndefined();
    expect(readPrevious(JSON.stringify({ version: "v", feeds: [{ url: "u", items: "no" }] }))).toBeUndefined();
  });
});

describe("an entry's article, as the server's clipper writes it", () => {
  it("is the feed's text with the feed named first, or its summary and a link when there is none", async () => {
    const { serverDeps } = await import("../scripts/feeds-file");
    const { article } = await serverDeps();
    const source = TRIAL_FEEDS.find((f) => f.title === "xkcd")!;
    const full = await article({ guid: "1", url: "https://xkcd.com/1/", title: "漫畫", summary: "", content: "<p>一段 <b>全文</b> [[不是提及]]</p>" }, source);
    expect(full.startsWith("*xkcd*\n\n")).toBe(true);
    expect(full).toContain("一段 **全文**");
    expect(full).not.toContain("[[不是提及]]");
    const short = await article({ guid: "2", url: "https://xkcd.com/2/", title: "漫畫", summary: "只有摘要" }, source);
    expect(short).toContain("只有摘要");
    expect(short).toContain("[閱讀原文](https://xkcd.com/2/)");
  });
});
