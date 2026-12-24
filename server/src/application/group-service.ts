import type { SpaceGroupRepository, SpaceRepository } from "../domain/repositories";
import { newGroup, renameGroup, type SpaceGroup } from "../domain/space-group";
import type { Viewer } from "../domain/viewer";
import type { UnitOfWork } from "./unit-of-work";

/** Use cases on the bookshelf's groups. Writes are the owner's (the HTTP layer checks who is asking). */
export interface GroupService {
  /** owner: every group; visitor: none */
  list(viewer: Viewer): SpaceGroup[];
  create(name: string): SpaceGroup;
  /** undefined for a missing or deleted group */
  rename(id: string, name: string): SpaceGroup | undefined;
  /** its spaces become ungrouped; false when missing or already deleted */
  delete(id: string): boolean;
}

export function createGroupService(deps: {
  uow: UnitOfWork;
  groups: SpaceGroupRepository;
  spaces: SpaceRepository;
  now: () => number;
  newId: () => string;
}): GroupService {
  const { uow, groups } = deps;
  return {
    list: (viewer) => (viewer === "owner" ? groups.list() : []),

    create(name) {
      const group = newGroup(deps.newId(), name, deps.now());
      uow.run(() => groups.add(group));
      return group;
    },

    rename(id, name) {
      const now = deps.now();
      return uow.run(() => {
        const current = groups.get(id);
        if (!current) return undefined;
        const group = renameGroup(current, name, now);
        groups.save(group);
        return group;
      });
    },

    delete(id) {
      const now = deps.now();
      return uow.run(() => {
        if (!groups.remove(id, now)) return false;
        deps.spaces.ungroupAll(id);
        return true;
      });
    },
  };
}
