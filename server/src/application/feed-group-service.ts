import type { FeedGroupRepository, FeedRepository } from "../domain/repositories";
import { newFeedGroup, renameFeedGroup, type FeedGroup } from "../domain/feed-group";
import type { UnitOfWork } from "./unit-of-work";

/** Use cases on the groups of the inbox's subscriptions: the owner's alone (the HTTP layer checks who is asking). */
export interface FeedGroupService {
  /** by when each was made */
  list(): FeedGroup[];
  create(name: string): FeedGroup;
  /** undefined for a missing or deleted group */
  rename(id: string, name: string): FeedGroup | undefined;
  /** its subscriptions become ungrouped; false when missing or already deleted */
  delete(id: string): boolean;
}

export function createFeedGroupService(deps: {
  uow: UnitOfWork;
  groups: FeedGroupRepository;
  feeds: FeedRepository;
  now: () => number;
  newId: () => string;
}): FeedGroupService {
  const { uow, groups } = deps;
  return {
    list: () => groups.list(),

    create(name) {
      const group = newFeedGroup(deps.newId(), name, deps.now());
      uow.run(() => groups.add(group));
      return group;
    },

    rename(id, name) {
      const now = deps.now();
      return uow.run(() => {
        const current = groups.get(id);
        if (!current) return undefined;
        const group = renameFeedGroup(current, name, now);
        groups.save(group);
        return group;
      });
    },

    delete(id) {
      const now = deps.now();
      return uow.run(() => {
        if (!groups.remove(id, now)) return false;
        deps.feeds.ungroupAll(id);
        return true;
      });
    },
  };
}
