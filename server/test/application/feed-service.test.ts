import { describe, it, expect, beforeEach } from "vitest";
import { cuesOf, paragraphsOf, transcriptMarkdown } from "../../src/domain/transcript";
import { openDb } from "../../src/db/open";
import { createServices, type Services } from "../../src/services";
import { ImportError, type PageClipper, type PageReader } from "../../src/application/page-reader";
import type { FeedContent, FeedReader, FeedVersion } from "../../src/application/feed-reader";

const day = 86_400_000;
let t: number; let n: number; let db: ReturnType<typeof openDb>; let services: Services;
let feeds: Record<string, FeedContent | Error>;
let versions: Record<string, FeedVersion>;
let asked: { url: string; since: FeedVersion }[];
let transcripts: Record<string, string>;
let pagesRead: string[];

const reader: FeedReader = {
  async discover(url) {
    const real = url === "https://blog.example/" ? "https://blog.example/feed" : url;
    const feed = feeds[real];
    if (!feed) throw new ImportError("no_feed");
    if (feed instanceof Error) throw feed;
    return { url: real, feed, ...versions[real] };
  },
  async fetch(url, since) {
    asked.push({ url, since });
    const feed = feeds[url];
    if (!feed) throw new ImportError("fetch_failed", "HTTP 404");
    if (feed instanceof Error) throw feed;
    if (since.etag && since.etag === versions[url]?.etag) return { status: "unchanged" };
    return { status: "changed", feed, ...versions[url] };
  },
  async readTranscript(url, type) {
    const text = transcripts[url];
    if (text === undefined) throw new ImportError("fetch_failed", "HTTP 404");
    return transcriptMarkdown(paragraphsOf(cuesOf(text, type)));
  },
  async parseOpml(xml) {
    if (xml === "huge") return Array.from({ length: 201 }, (_, i) => ({ url: `https://s${i}.example/rss`, title: "" }));
    return xml === "opml" ? [{ url: "https://blog.example/feed", title: "部落格" }, { url: "https://nope.example/", title: "壞的" }, { url: "https://two.example/rss", title: "" }] : [];
  },
};
let unreadable: Map<string, ImportError>;
/** pages say no title of their own */
let unnamed = false;
const pages: PageReader = {
  async read(url) {
    pagesRead.push(url);
    const err = unreadable.get(url);
    if (err) throw err;
    return { url, title: unnamed ? "" : `頁面 ${url}`, markdown: "內文\n" };
  },
};

let clipped: { url: string; html: string; selection: boolean }[];
const clipper: PageClipper = {
  async clip(page) {
    clipped.push(page);
    if (!page.html.includes("<p>")) throw new ImportError("no_content");
    return { title: "剪下的影片", markdown: "影片說明\n" };
  },
};

beforeEach(() => {
  t = 100 * day; n = 0;
  db = openDb(":memory:");
  feeds = {
    "https://blog.example/feed": {
      title: "部落格", siteUrl: "https://blog.example/",
      items: [
        { guid: "1", url: "https://blog.example/1", title: "新的", summary: "摘要", publishedAt: 99 * day },
        { guid: "2", url: "https://blog.example/2", title: "沒日期", summary: "" },
        { guid: "old", url: "https://blog.example/old", title: "太舊", summary: "", publishedAt: 60 * day },
      ],
    },
    "https://two.example/rss": { title: "第二", items: [{ guid: "a", url: "https://two.example/a", title: "A", summary: "", publishedAt: 98 * day }] },
  };
  versions = { "https://blog.example/feed": { etag: '"v1"' } };
  asked = [];
  transcripts = {};
  pagesRead = [];
  unreadable = new Map();
  services = createServices(db, { now: () => t, newId: () => `id${++n}`, pageReader: pages, feedReader: reader });
});

/** what saving an entry was before the inbox kept articles: fetched and kept in 文件 (a folder, else 未分類) */
const saveItem = async (id: string, folderId?: string) => {
  const r = await services.feeds.keep(id, folderId ?? null);
  return r && { article: r };
};

describe("FeedService", () => {
  it("puts subscriptions in groups without touching their updatedAt, and ungroups them when the group goes", async () => {
    const { feed } = await services.feeds.subscribe("https://blog.example/feed");
    const group = services.feedGroups.create("技術");
    t += 1000;
    expect(services.feeds.update(feed.id, { groupId: group.id })).toEqual({ ...feed, groupId: group.id });
    expect(() => services.feeds.update(feed.id, { groupId: "nope" })).toThrow("group_not_found");
    expect(services.feeds.update("nope", { groupId: group.id })).toBeUndefined();
    expect(services.feeds.list()[0]!.groupId).toBe(group.id);
    t += 1000;
    expect(services.feedGroups.delete(group.id)).toBe(true);
    expect(services.feedGroups.delete(group.id)).toBe(false);
    expect(services.feeds.list()[0]!.groupId).toBeUndefined();
    expect(services.feedGroups.rename(group.id, "x")).toBeUndefined();
  });

  it("subscribes to the feed a site announces and brings in its recent entries", async () => {
    const { existing, feed } = await services.feeds.subscribe("https://blog.example/");
    expect(existing).toBe(false);
    expect(feed).toEqual({ id: "id1", url: "https://blog.example/feed", title: "部落格", siteUrl: "https://blog.example/", createdAt: t, updatedAt: t });
    expect(services.feeds.inbox().map((i) => i.title)).toEqual(["沒日期", "新的"]);
    expect(services.feeds.list()).toEqual([expect.objectContaining({ id: "id1", unread: 2, fetchedAt: t })]);
  });

  it("subscribes to an address once, whether given as the site or the feed", async () => {
    const first = await services.feeds.subscribe("https://blog.example/feed");
    expect(await services.feeds.subscribe("https://blog.example/feed#x")).toEqual({ existing: true, feed: first.feed });
    expect(await services.feeds.subscribe("https://blog.example/")).toEqual({ existing: true, feed: first.feed });
    expect(services.feeds.list()).toHaveLength(1);
  });

  it("refuses an address with no feed", async () => {
    await expect(services.feeds.subscribe("https://nope.example/")).rejects.toMatchObject({ code: "no_feed" });
    await expect(services.feeds.subscribe("ftp://x")).rejects.toMatchObject({ code: "invalid_url" });
    expect(services.feeds.list()).toEqual([]);
  });

  it("refreshes from the version it has, adding only what is new, and records failures", async () => {
    const { feed } = await services.feeds.subscribe("https://blog.example/feed");
    const two = (await services.feeds.subscribe("https://two.example/rss")).feed;
    t += day;
    expect(await services.feeds.refresh(feed.id)).toEqual({ feedId: feed.id, added: 0 });
    expect(asked[0]).toEqual({ url: "https://blog.example/feed", since: { etag: '"v1"' } });
    (feeds["https://blog.example/feed"] as FeedContent).items.push({ guid: "3", url: "https://blog.example/3", title: "第三", summary: "", publishedAt: t });
    versions["https://blog.example/feed"] = { etag: '"v2"' };
    feeds["https://two.example/rss"] = new ImportError("timeout");
    const results = await services.feeds.refreshAll();
    expect(results).toHaveLength(2);
    expect(results).toEqual(expect.arrayContaining([{ feedId: feed.id, added: 1 }, { feedId: two.id, added: 0, error: "timeout" }]));
    expect(services.feeds.list().find((f) => f.id === two.id)).toMatchObject({ lastError: "timeout", unread: 1 });
    expect(services.feeds.inbox({ feedId: feed.id }).map((i) => i.title)).toEqual(["第三", "沒日期", "新的"]);
    expect(await services.feeds.refresh("nope")).toBeUndefined();
  });

  it("saves an entry as an article, skips another, and keeps the inbox to thirty days", async () => {
    const folder = services.reading.createFolder("讀過");
    await services.feeds.subscribe("https://blog.example/feed");
    const [undated, recent] = services.feeds.inbox();
    const saved = await saveItem(recent!.id, folder.id);
    expect(saved?.article).toMatchObject({ existing: false, article: { title: "頁面 https://blog.example/1", folderId: folder.id, sourceUrl: "https://blog.example/1" } });
    expect(services.feeds.skip(undated!.id)).toBe(true);
    expect(services.feeds.inbox()).toEqual([]);
    expect(services.feeds.skip("nope")).toBe(false);
    expect(await saveItem("nope")).toBeUndefined();
    // a skipped entry stays skipped while the feed still lists it
    t += day;
    versions["https://blog.example/feed"] = { etag: '"v2"' };
    await services.feeds.refreshAll();
    expect(services.feeds.inbox()).toEqual([]);
  });

  it("lists skipped and saved entries, the latest dealt with first, and brings a skipped one back for thirty days", async () => {
    const { feed } = await services.feeds.subscribe("https://blog.example/feed");
    await services.feeds.subscribe("https://two.example/rss");
    const [undated, recent, a] = services.feeds.inbox();
    expect([undated, recent, a].map((i) => i!.title)).toEqual(["沒日期", "新的", "A"]);
    services.feeds.skip(recent!.id);
    t += 1000;
    services.feeds.skip(a!.id);
    t += 1000;
    const saved = await saveItem(undated!.id);
    expect(services.feeds.handled("skipped").map((i) => [i.title, i.handledAt])).toEqual([["A", t - 1000], ["新的", t - 2000]]);
    expect(services.feeds.handled("skipped", { feedId: feed.id }).map((i) => i.title)).toEqual(["新的"]);
    expect(services.feeds.handled("saved")).toEqual([expect.objectContaining({ title: "沒日期", handledAt: t, articleId: saved!.article.article.id })]);
    // only saved entries carry their article
    expect(services.feeds.handled("skipped").some((i) => "articleId" in i)).toBe(false);

    // skipped, then hidden from the inbox by age: restored, it waits thirty days again
    t += 40 * day;
    expect(services.feeds.restoreItem(recent!.id)).toBe("restored");
    expect(services.feeds.inbox().map((i) => [i.title, i.fetchedAt])).toEqual([["新的", t]]);
    expect(services.feeds.inbox()[0]).not.toHaveProperty("handledAt");
    expect(services.feeds.handled("skipped").map((i) => i.title)).toEqual(["A"]);
    expect(services.feeds.list().find((f) => f.id === feed.id)).toMatchObject({ unread: 1 });
    expect(services.feeds.restoreItem(undated!.id)).toBe("not_skipped");
    expect(services.feeds.restoreItem(recent!.id)).toBe("not_skipped");
    expect(services.feeds.restoreItem("nope")).toBeUndefined();

    // a skipped entry can be saved after all
    await saveItem(a!.id);
    expect(services.feeds.handled("skipped")).toEqual([]);
    expect(services.feeds.handled("saved").map((i) => i.title)).toEqual(["A", "沒日期"]);

    // its article deleted from 文件: still listed as kept, but says the article is gone (and has nothing to open)
    services.reading.deleteArticle(saved!.article.article.id);
    const gone = services.feeds.handled("saved").find((i) => i.title === "沒日期");
    expect(gone).toMatchObject({ articleGone: true });
    expect(gone).not.toHaveProperty("articleId");
    expect(services.feeds.handled("saved").find((i) => i.title === "A")).not.toHaveProperty("articleGone");
  });

  it("forgets skipped and saved entries thirty days after their feed stops listing them", async () => {
    const { feed } = await services.feeds.subscribe("https://two.example/rss");
    services.feeds.skipFeed(feed.id);
    expect(services.feeds.handled("skipped")).toEqual([expect.objectContaining({ title: "A", handledAt: t })]);
    feeds["https://two.example/rss"] = { title: "第二", items: [] };
    t += 29 * day;
    await services.feeds.refreshAll();
    expect(services.feeds.handled("skipped").map((i) => i.title)).toEqual(["A"]);
    t += 2 * day;
    await services.feeds.refreshAll();
    expect(services.feeds.handled("skipped")).toEqual([]);
  });

  it("saves the feed's own full text when the page cannot be read, as the web clipper would keep it", async () => {
    const folder = services.reading.createFolder("讀過");
    const feed = feeds["https://blog.example/feed"] as FeedContent;
    feed.items[0] = { ...feed.items[0]!, content: `<p>feed 裡的<b>全文</b>，寫成 [[abc|提及]]。</p>` };
    await services.feeds.subscribe("https://blog.example/feed");
    const [undated, recent] = services.feeds.inbox();
    unreadable.set("https://blog.example/1", new ImportError("fetch_failed", "HTTP 403"));
    unreadable.set("https://blog.example/2", new ImportError("no_content"));
    asked = [];
    const saved = await saveItem(recent!.id, folder.id);
    expect(saved?.article).toMatchObject({ existing: false, article: { title: "新的", folderId: folder.id, sourceUrl: "https://blog.example/1" } });
    expect(saved?.article.article.body).toContain("**全文**");
    expect(saved?.article.article.body).not.toContain("[[abc");
    // read afresh, whatever version was seen last
    expect(asked).toEqual([{ url: "https://blog.example/feed", since: {} }]);
    // a feed without the entry's text has nothing to fall back on: the page's error stands and the entry waits
    await expect(saveItem(undated!.id)).rejects.toMatchObject({ code: "no_content" });
    expect(services.feeds.inbox().map((i) => i.id)).toEqual([undated!.id]);
  });

  it("reads an entry from the page the browser clipped (a YouTube video) into the inbox, reading nothing itself", async () => {
    clipped = [];
    services = createServices(db, { now: () => t, newId: () => `id${++n}`, pageReader: pages, pageClipper: clipper, feedReader: reader });
    await services.feeds.subscribe("https://blog.example/feed");
    const [undated, recent] = services.feeds.inbox();
    asked = [];
    const read = await services.feeds.clipItem(recent!.id, { title: "分頁標題", html: "<html><p>影片說明</p></html>" });
    expect(read).toMatchObject({ article: { title: "剪下的影片" }, inDocs: false });
    expect(services.feeds.article(read!.article.id)).toMatchObject({ sourceUrl: "https://blog.example/1", inboxSince: t });
    // the entry's own address, the whole page: the server fetched nothing
    expect(clipped).toEqual([{ url: "https://blog.example/1", html: "<html><p>影片說明</p></html>", selection: false }]);
    expect(asked).toEqual([]);
    // it waits still, with its full text
    expect(services.feeds.inbox().map((i) => [i.id, i.article?.id])).toEqual([[undated!.id, undefined], [recent!.id, read!.article.id]]);
    // a page with nothing to keep leaves the entry as it was
    await expect(services.feeds.clipItem(undated!.id, { html: "<html></html>" })).rejects.toMatchObject({ code: "no_content" });
    expect(services.feeds.inbox()[0]!.article).toBeUndefined();
    expect(await services.feeds.clipItem("nope", { html: "<p>x</p>" })).toBeUndefined();
  });

  it("drops entries thirty days after they leave their feed, and hides unread ones after thirty days", async () => {
    const { feed } = await services.feeds.subscribe("https://two.example/rss");
    t += 31 * day;
    expect(services.feeds.inbox()).toEqual([]);
    feeds["https://two.example/rss"] = { title: "第二", items: [] };
    await services.feeds.refreshAll();
    expect(db.prepare("SELECT COUNT(*) FROM feed_items").pluck().get()).toBe(0);
    expect(services.feeds.list()).toEqual([expect.objectContaining({ id: feed.id, unread: 0 })]);
  });

  it("skips everything one subscription has waiting, and nothing of the others", async () => {
    const { feed } = await services.feeds.subscribe("https://blog.example/feed");
    await services.feeds.subscribe("https://two.example/rss");
    expect(services.feeds.skipFeed(feed.id)).toBe(2);
    expect(services.feeds.inbox().map((i) => i.title)).toEqual(["A"]);
    expect(services.feeds.list().find((f) => f.id === feed.id)).toMatchObject({ unread: 0 });
    expect(services.feeds.skipFeed("nope")).toBeUndefined();
    t += day;
    versions["https://blog.example/feed"] = { etag: '"v2"' };
    await services.feeds.refreshAll();
    expect(services.feeds.inbox().map((i) => i.title)).toEqual(["A"]);
  });

  it("renames and unsubscribes, taking its inbox along", async () => {
    const { feed } = await services.feeds.subscribe("https://blog.example/feed");
    t += 1;
    expect(services.feeds.update(feed.id, { title: "改名" })).toMatchObject({ title: "改名", updatedAt: t });
    expect(services.feeds.update("nope", { title: "x" })).toBeUndefined();
    expect(services.feeds.unsubscribe(feed.id)).toBe(true);
    expect(services.feeds.unsubscribe(feed.id)).toBe(false);
    expect(services.feeds.list()).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) FROM feed_items").pluck().get()).toBe(0);
  });

  it("moves a subscription to another address once it reads, keeping its id, name, group and inbox", async () => {
    const { feed } = await services.feeds.subscribe("https://blog.example/feed");
    const group = services.feedGroups.create("技術");
    services.feeds.update(feed.id, { title: "我的部落格", groupId: group.id });
    feeds["https://new.example/rss"] = {
      title: "新家", siteUrl: "https://new.example/",
      items: [
        { guid: "1", url: "https://new.example/1", title: "新的（搬家後）", summary: "", publishedAt: 99 * day },
        { guid: "3", url: "https://new.example/3", title: "第三篇", summary: "", publishedAt: 99 * day },
      ],
    };
    versions["https://new.example/rss"] = { etag: '"n1"' };
    t += 1000;
    const moved = await services.feeds.changeUrl(feed.id, "https://new.example/rss");
    expect(moved).toMatchObject({ id: feed.id, url: "https://new.example/rss", siteUrl: "https://new.example/", title: "我的部落格", groupId: group.id, updatedAt: t });
    // the entries it had stay once; what the new address adds comes in
    const titles = services.feeds.inbox({ feedId: feed.id }).map((i) => i.title).sort();
    expect(titles).toEqual(["新的", "沒日期", "第三篇"].sort());
    // the next refresh asks the new address, with the version it just read
    asked = [];
    await services.feeds.refresh(feed.id);
    expect(asked).toEqual([{ url: "https://new.example/rss", since: { etag: '"n1"' } }]);
  });

  it("does not move a subscription to an address that cannot be read or is subscribed already", async () => {
    const { feed } = await services.feeds.subscribe("https://blog.example/feed");
    const two = (await services.feeds.subscribe("https://two.example/rss")).feed;
    await expect(services.feeds.changeUrl(feed.id, "https://nope.example/")).rejects.toMatchObject({ code: "no_feed" });
    await expect(services.feeds.changeUrl(feed.id, "not a url")).rejects.toMatchObject({ code: "invalid_url" });
    await expect(services.feeds.changeUrl(feed.id, two.url)).rejects.toMatchObject({ code: "already_subscribed" });
    expect(services.feeds.list().find((f) => f.id === feed.id)!.url).toBe("https://blog.example/feed");
    // its own address again changes nothing and reads nothing
    asked = [];
    expect(await services.feeds.changeUrl(feed.id, "https://blog.example/feed")).toEqual(feed);
    expect(await services.feeds.changeUrl("nope", "https://two.example/rss")).toBeUndefined();
  });

  it("subscribes to everything in an OPML file, saying how each went", async () => {
    const two = (await services.feeds.subscribe("https://two.example/rss")).feed;
    const rows = await services.feeds.importOpml("opml");
    const blog = services.feeds.list().find((f) => f.url === "https://blog.example/feed")!;
    expect(rows).toEqual([
      { url: "https://blog.example/feed", title: "部落格", status: "added", feedId: blog.id },
      { url: "https://nope.example/", title: "壞的", status: "failed", error: "no_feed" },
      { url: "https://two.example/rss", title: "第二", status: "existing", feedId: two.id },
    ]);
  });

  it("remembers a skipped entry through months of unchanged answers and failed fetches", async () => {
    const url = "https://blog.example/feed";
    await services.feeds.subscribe(url);
    const undated = services.feeds.inbox().find((i) => i.title === "沒日期")!;
    services.feeds.skip(undated.id);
    for (let i = 0; i < 31; i++) { t += day; await services.feeds.refreshAll(); }
    const content = feeds[url] as FeedContent;
    feeds[url] = new ImportError("timeout");
    for (let i = 0; i < 31; i++) { t += day; await services.feeds.refreshAll(); }
    content.items.push({ guid: "4", url: "https://blog.example/4", title: "第四", summary: "", publishedAt: t });
    feeds[url] = content;
    versions[url] = { etag: '"v2"' };
    t += day;
    await services.feeds.refreshAll();
    expect(services.feeds.inbox().map((i) => i.title)).toEqual(["第四"]);
  });

  it("forgets a version the feed no longer sends", async () => {
    const { feed } = await services.feeds.subscribe("https://blog.example/feed");
    versions["https://blog.example/feed"] = {};
    await services.feeds.refresh(feed.id);
    await services.feeds.refresh(feed.id);
    expect(asked.map((a) => a.since)).toEqual([{ etag: '"v1"' }, {}]);
  });

  it("marks podcast episodes in the inbox with their length, and fills them in for entries brought in before", async () => {
    feeds["https://pod.example/rss"] = { title: "Pod", items: [
      { guid: "e1", url: "https://pod.example/1", title: "第一集", summary: "", publishedAt: 99 * day },
    ] };
    const { feed } = await services.feeds.subscribe("https://pod.example/rss");
    expect(services.feeds.inbox({ feedId: feed.id })[0]).not.toHaveProperty("audio");
    feeds["https://pod.example/rss"] = { title: "Pod", items: [
      { guid: "e1", url: "https://pod.example/1", title: "第一集", summary: "", publishedAt: 99 * day,
        audio: { url: "https://cdn.example/1.mp3", type: "audio/mpeg" }, durationSec: 4385 },
      { guid: "e2", url: "https://pod.example/2", title: "第二集", summary: "", publishedAt: 99 * day + 1,
        audio: { url: "https://cdn.example/2.mp3" } },
    ] };
    await services.feeds.refresh(feed.id);
    const [second, first] = services.feeds.inbox({ feedId: feed.id });
    expect(second).toMatchObject({ title: "第二集", audio: {} });
    expect(first).toMatchObject({ title: "第一集", audio: { durationSec: 4385 } });
    // the address of the audio is the server's own business
    expect(JSON.stringify(services.feeds.inbox())).not.toContain("cdn.example");
  });

  describe("podcast episodes", () => {
    const episode = (extra: Partial<FeedContent["items"][number]> = {}) => ({
      guid: "e1", url: "https://pod.example/ep/1", title: "Ep. 1", summary: "notes", publishedAt: 99 * day,
      content: "<p>Show <b>notes</b> with [[x|y]].</p>", audio: { url: "https://cdn.example/1.mp3", type: "audio/mpeg" }, durationSec: 60,
      ...extra,
    });

    it("saves an episode from its feed: its notes and its audio, never its page", async () => {
      feeds["https://pod.example/rss"] = { title: "Pod", items: [episode()] };
      const folder = services.reading.createFolder("聽過");
      await services.feeds.subscribe("https://pod.example/rss");
      const [item] = services.feeds.inbox();
      const saved = await saveItem(item!.id, folder.id);
      expect(saved?.article).toMatchObject({ existing: false, article: {
        title: "Ep. 1", folderId: folder.id, sourceUrl: "https://pod.example/ep/1", audioUrl: "https://cdn.example/1.mp3",
      } });
      expect(saved!.article.article.body).toContain("**notes**");
      expect(saved!.article.article.body).not.toContain("[[x");
      expect(saved!.article.article.body).not.toContain("Transcript");
      expect(pagesRead).toEqual([]);
      expect(services.reading.getArticle(saved!.article.article.id)!.audioUrl).toBe("https://cdn.example/1.mp3");
      expect(services.feeds.inbox()).toEqual([]);
      // saved once
      expect(await services.reading.importArticle("https://pod.example/ep/1")).toMatchObject({ existing: true });
    });

    it("brings the transcript the feed links to along, as the reader follows it", async () => {
      feeds["https://pod.example/rss"] = { title: "Pod", items: [episode({ transcript: { url: "https://cdn.example/1.vtt", type: "text/vtt" } })] };
      transcripts["https://cdn.example/1.vtt"] = "WEBVTT\n\n00:00.000 --> 00:02.000\n<v Dave>Hello.\n\n00:02.000 --> 00:04.000\n<v Pat>Hi *there*.\n";
      await services.feeds.subscribe("https://pod.example/rss");
      const saved = await saveItem(services.feeds.inbox()[0]!.id);
      expect(saved!.article.article.body).toMatch(/notes[\s\S]*\n## Transcript\n\n\*\*0:00\*\* · \*\*Dave\*\*：Hello\.\n\n\*\*0:02\*\* · \*\*Pat\*\*：Hi \\\*there\\\*\.\n$/);
    });

    it("says in the inbox whether an episode read there has its transcript yet, and when its text last changed", async () => {
      feeds["https://pod.example/rss"] = { title: "Pod", items: [
        episode({ transcript: { url: "https://cdn.example/1.vtt", type: "text/vtt" } }),
        episode({ guid: "e2", url: "https://pod.example/ep/2", title: "Ep. 2" }),
      ] };
      transcripts["https://cdn.example/1.vtt"] = "WEBVTT\n\n00:00.000 --> 00:02.000\nHello.\n";
      await services.feeds.subscribe("https://pod.example/rss");
      for (const item of services.feeds.inbox()) await services.feeds.readItem(item.id);
      const byTitle = Object.fromEntries(services.feeds.inbox().map((i) => [i.title, i.article]));
      expect(byTitle["Ep. 1"]).toMatchObject({ audio: true, transcript: true, updatedAt: expect.any(Number) });
      expect(byTitle["Ep. 2"]).toMatchObject({ audio: true, updatedAt: expect.any(Number) });
      expect(byTitle["Ep. 2"]).not.toHaveProperty("transcript");
    });

    it("saves the episode without a transcript too long to keep, to be transcribed later", async () => {
      feeds["https://pod.example/rss"] = { title: "Pod", items: [episode({ transcript: { url: "https://cdn.example/1.vtt", type: "text/vtt" } })] };
      const at = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}.000`;
      transcripts["https://cdn.example/1.vtt"] = `WEBVTT\n\n${Array.from({ length: 40_000 }, (_, i) => `${at(i)} --> ${at(i + 1)}\n${"word ".repeat(20)}`).join("\n\n")}\n`;
      await services.feeds.subscribe("https://pod.example/rss");
      const saved = await saveItem(services.feeds.inbox()[0]!.id);
      expect(saved!.article.article.body).toContain("notes");
      expect(saved!.article.article.body).not.toContain("Transcript");
    });

    it("saves the episode without a transcript it cannot read, and with what the inbox knows when its feed cannot be read", async () => {
      feeds["https://pod.example/rss"] = { title: "Pod", items: [
        episode({ transcript: { url: "https://cdn.example/1.vtt", type: "text/vtt" } }),
        episode({ guid: "e2", url: "https://pod.example/ep/2", title: "Ep. 2", content: "", audio: { url: "https://cdn.example/2.mp3" } }),
      ] };
      await services.feeds.subscribe("https://pod.example/rss");
      const [second, first] = services.feeds.inbox();
      const one = await saveItem(first!.id);
      expect(one!.article.article.body).toContain("notes");
      expect(one!.article.article.body).not.toContain("Transcript");
      feeds["https://pod.example/rss"] = new ImportError("fetch_failed", "HTTP 500");
      const two = await saveItem(second!.id);
      expect(two!.article.article).toMatchObject({ title: "Ep. 2", body: "", sourceUrl: "https://pod.example/ep/2", audioUrl: "https://cdn.example/2.mp3" });
    });
  });

  it("shows an entry's image in the inbox, and fills it in for entries brought in before", async () => {
    feeds["https://pic.example/rss"] = { title: "Pic", items: [
      { guid: "e1", url: "https://pic.example/1", title: "第一篇", summary: "", publishedAt: 99 * day },
    ] };
    const { feed } = await services.feeds.subscribe("https://pic.example/rss");
    expect(services.feeds.inbox({ feedId: feed.id })[0]).not.toHaveProperty("image");
    feeds["https://pic.example/rss"] = { title: "Pic", items: [
      { guid: "e1", url: "https://pic.example/1", title: "第一篇", summary: "", publishedAt: 99 * day, image: "https://cdn.example/1.jpg" },
      { guid: "e2", url: "https://pic.example/2", title: "第二篇", summary: "", publishedAt: 99 * day + 1, image: "https://cdn.example/2.jpg" },
    ] };
    await services.feeds.refresh(feed.id);
    const [second, first] = services.feeds.inbox({ feedId: feed.id });
    expect(second).toMatchObject({ title: "第二篇", image: "https://cdn.example/2.jpg" });
    expect(first).toMatchObject({ title: "第一篇", image: "https://cdn.example/1.jpg" });
  });

  it("refuses an OPML file with more than 200 subscriptions", async () => {
    await expect(services.feeds.importOpml("huge")).rejects.toMatchObject({ code: "too_large" });
    expect(services.feeds.list()).toEqual([]);
  });

  it("stops refreshing and importing once the server is stopping", async () => {
    let stopping = false;
    const s = createServices(openDb(":memory:"), { now: () => t, newId: () => `x${++n}`, pageReader: pages, feedReader: reader, stopping: () => stopping });
    await s.feeds.subscribe("https://blog.example/feed");
    await s.feeds.subscribe("https://two.example/rss");
    stopping = true;
    expect(await s.feeds.refreshAll()).toEqual([]);
    expect(await s.feeds.importOpml("opml")).toEqual([]);
  });
});

describe("FeedService: articles in the inbox", () => {
  it("reads an entry's full text into the inbox: the entry waits still, with it, for thirty days from now", async () => {
    await services.feeds.subscribe("https://blog.example/feed");
    const [, recent] = services.feeds.inbox();
    t += day;
    const read = await services.feeds.readItem(recent!.id);
    expect(read).toEqual({ article: { id: expect.any(String), title: "頁面 https://blog.example/1" }, inDocs: false });
    const item = services.feeds.inbox().find((i) => i.id === recent!.id)!;
    expect(item).toMatchObject({ origin: "feed", fetchedAt: t, article: { id: read!.article.id, inboxSince: t, title: "頁面 https://blog.example/1" } });
    expect(services.reading.getArticle(read!.article.id)).toBeUndefined();
    expect(services.reading.listArticles()).toEqual([]);
    // read again: the same article, fetched once
    expect(await services.feeds.readItem(recent!.id)).toEqual(read);
    expect(pagesRead).toEqual(["https://blog.example/1"]);
    expect(services.feeds.article(recent!.id)?.id).toBe(read!.article.id);
    expect(services.feeds.article(read!.article.id)?.body).toBe("內文\n");
    // read in the inbox, it says which subscription it came from
    expect(services.feeds.article(read!.article.id)?.inboxSource).toBe(recent!.origin === "feed" ? recent!.feedTitle : "");
    expect(await services.feeds.readItem("nope")).toBeUndefined();
  });

  it("names an entry's article by the entry when its page says no title, never by its address", async () => {
    unnamed = true;
    try {
      await services.feeds.subscribe("https://blog.example/feed");
      const item = services.feeds.inbox().find((i) => i.url === "https://blog.example/1")!;
      expect((await services.feeds.readItem(item.id))!.article.title).toBe(item.title);
    } finally { unnamed = false; }
  });

  it("counts an entry whose address is in 文件 already as kept, and opens that article", async () => {
    const before = await services.reading.importArticle("https://blog.example/1", services.reading.createFolder("讀過").id);
    await services.feeds.subscribe("https://blog.example/feed");
    const recent = services.feeds.inbox().find((i) => i.url === "https://blog.example/1")!;
    expect(await services.feeds.readItem(recent.id)).toEqual({ article: { id: before.article.id, title: before.article.title }, inDocs: true });
    expect(services.feeds.inbox().map((i) => i.id)).not.toContain(recent.id);
    expect(services.feeds.handled("saved")).toEqual([expect.objectContaining({ id: recent.id, articleId: before.article.id })]);
  });

  it("keeps an entry in 文件: fetched first if need be, its article's id and version as they were", async () => {
    const folder = services.reading.createFolder("AI 工程");
    await services.feeds.subscribe("https://blog.example/feed");
    const [undated, recent] = services.feeds.inbox();
    const read = await services.feeds.readItem(recent!.id);
    const kept = await services.feeds.keep(recent!.id, folder.id);
    expect(kept).toMatchObject({ existing: false, article: { id: read!.article.id, folderId: folder.id, version: 1 } });
    expect(services.feeds.inbox().map((i) => i.id)).toEqual([undated!.id]);
    expect(services.feeds.handled("saved")).toEqual([expect.objectContaining({ id: recent!.id, articleId: read!.article.id })]);
    // only its summary: read, then kept (未分類)
    const plain = await services.feeds.keep(undated!.id, null);
    expect(plain?.article).toMatchObject({ sourceUrl: "https://blog.example/2" });
    expect(plain?.article.folderId).toBeUndefined();
    expect(services.feeds.inbox()).toEqual([]);
    await expect(services.feeds.keep("nope", "nofolder")).rejects.toMatchObject({ code: "folder_not_found" });
    expect(await services.feeds.keep("nope", null)).toBeUndefined();
  });

  it("skips an entry with its article and undoes it; 全部略過 leaves the entries read alone", async () => {
    const { feed } = await services.feeds.subscribe("https://blog.example/feed");
    const [undated, recent] = services.feeds.inbox();
    const read = await services.feeds.readItem(recent!.id);
    expect(services.feeds.skip(recent!.id)).toBe(true);
    expect(services.feeds.inbox().map((i) => i.id)).toEqual([undated!.id]);
    expect(services.feeds.article(read!.article.id)).toBeUndefined();
    expect(services.feeds.unskip(recent!.id)).toBe(true);
    expect(services.feeds.unskip(recent!.id)).toBe(false);
    expect(services.feeds.inbox().find((i) => i.id === recent!.id)?.article?.id).toBe(read!.article.id);
    expect(services.feeds.skipFeed(feed.id)).toBe(1);
    expect(services.feeds.inbox().map((i) => i.id)).toEqual([recent!.id]);
    // skipped, then brought back from 已略過: thirty days again, its article too
    services.feeds.skip(recent!.id);
    t += 5 * day;
    expect(services.feeds.restoreItem(recent!.id)).toBe("restored");
    expect(services.feeds.inbox()[0]).toMatchObject({ fetchedAt: t, article: { inboxSince: t } });
  });

  it("keeps an entry while its article waits, though its feed stopped listing it", async () => {
    await services.feeds.subscribe("https://two.example/rss");
    const [a] = services.feeds.inbox();
    await services.feeds.readItem(a!.id);
    feeds["https://two.example/rss"] = { title: "第二", items: [] };
    t += 31 * day;
    await services.feeds.refreshAll();
    expect(db.prepare("SELECT COUNT(*) FROM feed_items").pluck().get()).toBe(1);
  });

  it("leaves what was read in the inbox when its subscription goes, under the subscription's name", async () => {
    const { feed } = await services.feeds.subscribe("https://two.example/rss");
    const [a] = services.feeds.inbox();
    const read = await services.feeds.readItem(a!.id);
    services.feeds.unsubscribe(feed.id);
    expect(services.feeds.inbox()).toEqual([expect.objectContaining({ id: read!.article.id, origin: "saved", source: "第二", title: read!.article.title })]);
    expect(services.feeds.sources()).toEqual([{ source: null, unread: 0 }, { source: "第二", unread: 1 }]);
  });

  it("lists what was sent in beside the entries, under 存網址 or its own name", async () => {
    await services.feeds.subscribe("https://two.example/rss");
    t += day;
    const clip = services.reading.addToInbox({ title: "剪下的", body: "x", sourceUrl: "https://clip.example/" });
    t += 1;
    const news = services.reading.addToInbox({ title: "每日新聞 11/24", body: "y", source: "每日新聞" });
    expect(services.feeds.inbox().map((i) => i.title)).toEqual(["每日新聞 11/24", "剪下的", "A"]);
    expect(services.feeds.inbox({ source: null }).map((i) => i.id)).toEqual([clip.id]);
    expect(services.feeds.inbox({ source: "每日新聞" })).toEqual([expect.objectContaining({ id: news.id, origin: "saved", source: "每日新聞", url: "" })]);
    expect(services.feeds.sources()).toEqual([{ source: null, unread: 1 }, { source: "每日新聞", unread: 1 }]);
    expect(services.feeds.skip(clip.id)).toBe(true);
    expect(services.feeds.sources()).toEqual([{ source: null, unread: 0 }, { source: "每日新聞", unread: 1 }]);
    // saved again from its address while skipped: back, from now
    t += day;
    expect(await services.reading.importArticle("https://clip.example/")).toMatchObject({ existing: true, article: { id: clip.id, inboxSince: t } });
    expect(services.feeds.inbox({ source: null }).map((i) => i.id)).toEqual([clip.id]);
  });

  it("lists 存網址 first, above the other sources (the reviews still there from before 2026-12-25 among them)", () => {
    services.reading.addToInbox({ title: "剪下的", body: "x", sourceUrl: "https://clip.example/" });
    services.reading.addToInbox({ title: "AI 簡報", body: "y", source: "AI 簡報" });
    services.reading.addToInbox({ title: "12/15 的回顧", body: "z", source: "每日回顧" });
    expect(services.feeds.sources().map((c) => c.source)).toEqual([null, "AI 簡報", "每日回顧"]);
  });
});
