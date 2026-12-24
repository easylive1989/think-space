import type { FeedGroupRecord } from "@think/shared";

/**
 * The FeedGroup aggregate: a section of the inbox's subscriptions. A subscription sits in at most one group and groups
 * do not nest. Deleting a group leaves its subscriptions ungrouped, unchanged otherwise (their inbox stays). The
 * owner's alone, like the rest of the inbox.
 */
export type FeedGroup = FeedGroupRecord;

export const newFeedGroup = (id: string, name: string, now: number): FeedGroup =>
  ({ id, name, createdAt: now, updatedAt: now });

export const renameFeedGroup = (group: FeedGroup, name: string, now: number): FeedGroup =>
  ({ ...group, name, updatedAt: now });
