import type Database from "better-sqlite3";
import type { Feed } from "../../domain/feed";
import type { FeedRepository } from "../../domain/repositories";

interface FeedRow {
  id: string; url: string; title: string; site_url: string | null; group_id: string | null; created_at: number; updated_at: number;
}
const FEED_COLUMNS = "id, url, title, site_url, group_id, created_at, updated_at";

const toFeed = (r: FeedRow): Feed => ({
  id: r.id, url: r.url, title: r.title, ...(r.site_url ? { siteUrl: r.site_url } : {}), ...(r.group_id ? { groupId: r.group_id } : {}),
  createdAt: r.created_at, updatedAt: r.updated_at,
});

export function createSqliteFeedRepository(db: Database.Database): FeedRepository {
  const select = db.prepare<[string], FeedRow>(`SELECT ${FEED_COLUMNS} FROM feeds WHERE id = ? AND deleted = 0`);
  const byUrl = db.prepare<[string], FeedRow>(`SELECT ${FEED_COLUMNS} FROM feeds WHERE url = ? AND deleted = 0 ORDER BY created_at LIMIT 1`);
  const insert = db.prepare("INSERT INTO feeds (id, url, title, site_url, group_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const update = db.prepare("UPDATE feeds SET url = ?, title = ?, site_url = ?, group_id = ?, updated_at = ? WHERE id = ?");
  const ungroup = db.prepare("UPDATE feeds SET group_id = NULL WHERE group_id = ?");
  const softDelete = db.prepare("UPDATE feeds SET deleted = 1, updated_at = ? WHERE id = ? AND deleted = 0");

  return {
    list: () => db.prepare<[], FeedRow>(`SELECT ${FEED_COLUMNS} FROM feeds WHERE deleted = 0 ORDER BY title, id`).all().map(toFeed),

    get(id) {
      const row = select.get(id);
      return row && toFeed(row);
    },

    findByUrl(url) {
      const row = byUrl.get(url);
      return row && toFeed(row);
    },

    add(feed) {
      insert.run(feed.id, feed.url, feed.title, feed.siteUrl ?? null, feed.groupId ?? null, feed.createdAt, feed.updatedAt);
    },

    save(feed) {
      update.run(feed.url, feed.title, feed.siteUrl ?? null, feed.groupId ?? null, feed.updatedAt, feed.id);
    },

    ungroupAll(groupId) {
      ungroup.run(groupId);
    },

    remove(id, now) {
      if (softDelete.run(now, id).changes === 0) return false;
      return true;
    },
  };
}
