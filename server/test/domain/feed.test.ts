import { describe, it, expect } from "vitest";
import { INBOX_DAYS, inboxCutoff, isFreshEntry, moveFeedTo, newFeed, renameFeed } from "../../src/domain/feed";

describe("Feed", () => {
  it("is made from what was read, named by its site when it has no title", () => {
    expect(newFeed("f1", { url: "https://a.example/rss", title: "  好站 ", siteUrl: "https://a.example/" }, 5)).toEqual({
      id: "f1", url: "https://a.example/rss", title: "好站", siteUrl: "https://a.example/", createdAt: 5, updatedAt: 5,
    });
    expect(newFeed("f2", { url: "https://b.example/rss", title: " " }, 5).title).toBe("b.example");
    expect(Array.from(newFeed("f3", { url: "https://c.example/", title: "長".repeat(300) }, 5).title)).toHaveLength(200);
  });

  it("is renamed; a blank name keeps the old one", () => {
    const f = newFeed("f1", { url: "https://a.example/rss", title: "A" }, 1);
    expect(renameFeed(f, " B ", 9)).toMatchObject({ title: "B", updatedAt: 9 });
    expect(renameFeed(f, "  ", 9)).toBe(f);
  });

  it("moves to another address, taking the site it names (or none)", () => {
    const f = newFeed("f1", { url: "https://a.example/rss", title: "A", siteUrl: "https://a.example/" }, 1);
    expect(moveFeedTo(f, { url: "https://b.example/feed", siteUrl: "https://b.example/" }, 9))
      .toEqual({ ...f, url: "https://b.example/feed", siteUrl: "https://b.example/", updatedAt: 9 });
    expect(moveFeedTo(f, { url: "https://b.example/feed" }, 9)).not.toHaveProperty("siteUrl");
    expect(moveFeedTo(f, { url: f.url, siteUrl: "https://a.example/" }, 9)).toBe(f);
  });

  it("keeps the inbox to the last thirty days", () => {
    const day = 86_400_000;
    const now = 100 * day;
    expect(INBOX_DAYS).toBe(30);
    expect(inboxCutoff(now)).toBe(70 * day);
    expect(isFreshEntry({ publishedAt: 71 * day }, now)).toBe(true);
    expect(isFreshEntry({ publishedAt: 69 * day }, now)).toBe(false);
    expect(isFreshEntry({}, now)).toBe(true);
  });
});
