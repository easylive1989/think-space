import type { FeedGroupRecord, FeedListItem } from "@think/shared";
import { compareNames } from "../i18n/format";

export const UNGROUPED = "ungrouped";

/** one part of the inbox's side column: a group of subscriptions, or the subscriptions in none */
export interface InboxSection {
  /** the group's id, or UNGROUPED */
  key: string;
  /** null for the ungrouped */
  group: FeedGroupRecord | null;
  feeds: FeedListItem[];
  /** how many entries wait in the section's subscriptions */
  unread: number;
}

const byName = compareNames;

/**
 * The side column's sections: groups by name, then the ungrouped subscriptions; each by name. Without groups it is
 * one untitled section. Empty groups are there to drop subscriptions into.
 */
export function inboxSections(feeds: FeedListItem[], groups: FeedGroupRecord[]): InboxSection[] {
  const sorted = [...feeds].sort((a, b) => byName(a.title, b.title));
  const section = (key: string, group: FeedGroupRecord | null, these: FeedListItem[]): InboxSection =>
    ({ key, group, feeds: these, unread: these.reduce((n, f) => n + f.unread, 0) });
  const known = new Set(groups.map((g) => g.id));
  const ungrouped = section(UNGROUPED, null, sorted.filter((f) => !f.groupId || !known.has(f.groupId)));
  if (groups.length === 0) return [ungrouped];
  return [
    ...[...groups].sort((a, b) => byName(a.name, b.name)).map((g) => section(g.id, g, sorted.filter((f) => f.groupId === g.id))),
    ungrouped,
  ];
}
