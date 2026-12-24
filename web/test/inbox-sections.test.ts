import { describe, it, expect } from "vitest";
import type { FeedGroupRecord, FeedListItem } from "@think/shared";
import { inboxSections } from "../src/reader/inbox-sections";

const feed = (id: string, title: string, unread = 0, groupId?: string): FeedListItem =>
  ({ id, url: `https://${id}.example/rss`, title, createdAt: 0, updatedAt: 0, unread, ...(groupId ? { groupId } : {}) });
const group = (id: string, name: string): FeedGroupRecord => ({ id, name, createdAt: 0, updatedAt: 0 });

describe("inboxSections", () => {
  it("is one untitled section, by name, when there are no groups", () => {
    expect(inboxSections([feed("b", "B"), feed("a", "A", 2)], [])).toEqual([
      { key: "ungrouped", group: null, feeds: [feed("a", "A", 2), feed("b", "B")], unread: 2 }]);
  });

  it("puts groups by name first, each with its subscriptions by name and how many wait, and ends with the ungrouped", () => {
    const feeds = [feed("a", "Zed", 1, "g2"), feed("b", "B", 4), feed("c", "C", 0, "g1"), feed("d", "Alpha", 2, "g2")];
    const sections = inboxSections(feeds, [group("g2", "Tech"), group("g1", "News"), group("g3", "Empty")]);
    expect(sections.map((s) => [s.key, s.feeds.map((f) => f.id), s.unread])).toEqual([
      ["g3", [], 0], ["g1", ["c"], 0], ["g2", ["d", "a"], 3], ["ungrouped", ["b"], 4]]);
  });

  it("treats a subscription whose group is unknown as ungrouped", () => {
    expect(inboxSections([feed("a", "A", 0, "gone")], [group("g1", "G")]).at(-1)!.feeds.map((f) => f.id)).toEqual(["a"]);
  });
});
