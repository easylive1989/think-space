import { describe, it, expect, beforeEach } from "vitest";
import { migrate } from "../../server/src/db/schema";
import { createTrialApp, FEED_LOOK_MS } from "../src/app";
import { TRIAL_FEEDS, type TrialFeeds, type TrialEntry } from "../src/feeds";
import { siteFeeds, FEEDS_FILE_WAIT_MS } from "../src/trial-feeds";
import type { TrialDatabase } from "../src/sqlite";
import { wasmSqlite, ORIGIN, json } from "./helpers";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 19, 12);
const reporter = TRIAL_FEEDS.find((f) => f.title === "報導者");
const xkcd = TRIAL_FEEDS.find((f) => f.title === "xkcd");

const entry = (feed: string, n: number, extra: Partial<TrialEntry> = {}): TrialEntry => ({
  guid: `${feed}-${n}`, url: `https://${feed}.example/${n}`, title: `${feed} 第 ${n} 則`, summary: `摘要 ${n}`,
  publishedAt: NOW - n * DAY, article: `*${feed}*\n\n第 ${n} 則的全文。\n`, ...extra,
});

let db: TrialDatabase;
let clock: number;
let file: TrialFeeds;
let reads: number;
let app: ReturnType<typeof createTrialApp>;
const call = (path: string, init?: RequestInit) => app.request(`${ORIGIN}${path}`, init);
const inbox = async (query = "") => (await (await call(`/api/inbox${query}`)).json()) as { id: string; title: string; feedId: string }[];

beforeEach(async () => {
  db = (await wasmSqlite()).open();
  migrate(db as never);
  clock = NOW;
  reads = 0;
  file = {
    version: "v1",
    feeds: [
      { url: reporter!.url, title: reporter!.title, siteUrl: "https://www.twreporter.org", fetchedAt: NOW, items: [entry("reporter", 1), entry("reporter", 2)] },
      { url: xkcd!.url, title: xkcd!.title, fetchedAt: NOW, items: [entry("xkcd", 1, { image: "https://imgs.xkcd.com/1.png" })] },
      // a feed the trial does not list is never read, whatever the file says
      { url: "https://elsewhere.example/feed", title: "不在清單上", fetchedAt: NOW, items: [entry("elsewhere", 1)] },
    ],
  };
  app = createTrialApp(db, { now: () => clock, feeds: async () => { reads++; return structuredClone(file); } });
});

describe("the trial's fixed RSS", () => {
  it("subscribes to the listed feeds the file has, and lists their entries in the inbox", async () => {
    const feeds = (await (await call("/api/feeds")).json()) as { url: string; title: string; unread: number }[];
    expect(feeds.map((f) => [f.title, f.unread])).toEqual([["xkcd", 1], ["報導者", 2]]);
    expect((await inbox()).map((i) => i.title).sort()).toEqual(["reporter 第 1 則", "reporter 第 2 則", "xkcd 第 1 則"]);
    expect(await (await call("/api/feed-groups")).json()).toEqual([]);
  });

  it("skips, brings back and saves an entry as the article written for it", async () => {
    const [first] = (await inbox()).filter((i) => i.title === "reporter 第 1 則");
    expect((await call(`/api/inbox/${first!.id}/skip`, json("POST"))).status).toBe(204);
    expect((await inbox()).some((i) => i.id === first!.id)).toBe(false);
    expect((await call(`/api/inbox/${first!.id}/restore`, json("POST"))).status).toBe(204);
    const saved = await call(`/api/inbox/${first!.id}/save`, json("POST", {}));
    expect(saved.status).toBe(200);
    const { article } = (await saved.json()) as { article: { article: { id: string } } };
    const read = (await (await call(`/api/articles/${article.article.id}`)).json()) as { title: string; body: string; sourceUrl: string };
    expect(read).toMatchObject({ title: "reporter 第 1 則", sourceUrl: "https://reporter.example/1" });
    expect(read.body).toContain("第 1 則的全文。");
    expect((await inbox("?state=saved")).map((i) => i.id)).toEqual([first!.id]);
  });

  it("brings in a new file's entries once, at most once a minute, and keeps those it had", async () => {
    await inbox();
    file = { ...file, version: "v2" };
    file.feeds[1]!.items = [entry("xkcd", 0), ...file.feeds[1]!.items];
    // within the minute: the inbox as it was
    expect((await inbox()).some((i) => i.title === "xkcd 第 0 則")).toBe(false);
    clock += FEED_LOOK_MS;
    const titles = (await inbox()).map((i) => i.title).sort();
    expect(titles).toEqual(["reporter 第 1 則", "reporter 第 2 則", "xkcd 第 0 則", "xkcd 第 1 則"]);
    clock += FEED_LOOK_MS;
    expect((await inbox()).length).toBe(4);
  });

  it("writes nothing when it looks again and the file is the same one", async () => {
    await inbox();
    const before = db.totalChanges();
    clock += FEED_LOOK_MS;
    expect((await inbox()).length).toBe(3);
    expect(db.totalChanges()).toBe(before);
  });

  it("has nothing to show while the file cannot be read, and tries again later", async () => {
    const real = file;
    app = createTrialApp(db, { now: () => clock, feeds: async () => { throw new Error("offline"); } });
    expect(await inbox()).toEqual([]);
    app = createTrialApp(db, { now: () => clock, feeds: async () => real });
    expect((await inbox()).length).toBe(3);
  });
});

describe("trial-feeds.json off the site", () => {
  it("is given up on when it takes too long (the inbox waits for it)", async () => {
    let asked: RequestInit | undefined;
    const read = siteFeeds(async (_, init) => { asked = init; return new Response(JSON.stringify({ version: "v", feeds: [] })); });
    expect(await read()).toEqual({ version: "v", feeds: [] });
    expect(asked?.signal).toBeInstanceOf(AbortSignal);
    expect(FEEDS_FILE_WAIT_MS).toBeLessThanOrEqual(20_000);
  });

  it("is no feeds when the site answers with something else", async () => {
    await expect(siteFeeds(async () => new Response("<!doctype html>", { headers: { "content-type": "text/html" } }))()).rejects.toThrow();
    await expect(siteFeeds(async () => new Response("nope", { status: 404 }))()).rejects.toThrow();
  });
});
