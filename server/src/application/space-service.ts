import { buildLoopChart, buildMindNode, orderBetween, type ElementInput, type SpaceKind, type SpaceListItem } from "@think/shared";
import { DomainError } from "../domain/errors";
import type { ElementRepository, SpaceGroupRepository, SpaceRepository } from "../domain/repositories";
import { revisionsSeenBy, type Revisions } from "../domain/shared-card";
import { changeSpace, listedSpace, newSpace, type Space, type SpacePatch } from "../domain/space";
import { canSeeSpace, type Viewer } from "../domain/viewer";
import type { UnitOfWork } from "./unit-of-work";

/** Use cases on spaces. Reads take the viewer; writes are the owner's (the HTTP layer checks who is asking). */
export interface SpaceService {
  /** with when each space or its canvas last changed */
  list(viewer: Viewer): SpaceListItem[];
  /** undefined when missing, deleted, or hidden from the viewer: to a visitor these are the same */
  find(viewer: Viewer, id: string): Space | undefined;
  /** the canvas revision, under the same visibility as find */
  revision(viewer: Viewer, id: string): number | undefined;
  /** the canvas revision and how often other spaces rewrote this one's shared cards, as the viewer is told them */
  revisions(viewer: Viewer, id: string): Revisions | undefined;
  /** kind: a diagram board (a mind map is made with its centre, named as the map); absent: a free board */
  create(name: string, kind?: SpaceKind): Space;
  /** undefined for a missing space; throws DomainError("group_not_found") for a missing or deleted group */
  update(id: string, patch: SpacePatch): Space | undefined;
  /** deletes the space with its canvas; false when missing or already deleted */
  delete(id: string): boolean;
}

export function createSpaceService(deps: {
  uow: UnitOfWork;
  spaces: SpaceRepository;
  groups: SpaceGroupRepository;
  elements: ElementRepository;
  now: () => number;
  newId: () => string;
}): SpaceService {
  const { uow, spaces } = deps;

  const find = (viewer: Viewer, id: string) => {
    const space = spaces.get(id);
    return space && canSeeSpace(viewer) ? space : undefined;
  };
  const revisions = (viewer: Viewer, id: string) => (find(viewer, id)
    ? revisionsSeenBy(viewer, { revision: spaces.revision(id)!, cardRevision: spaces.cardRevision(id)! }) : undefined);

  return {
    list(viewer) {
      if (!canSeeSpace(viewer)) return [];
      const changed = deps.elements.lastChangeBySpace();
      return spaces.list().map((s) => listedSpace(s, changed.get(s.id)));
    },
    find,
    revision: (viewer, id) => revisions(viewer, id)?.revision,
    revisions,

    create(name, kind) {
      const now = deps.now();
      const space = newSpace(deps.newId(), name, now, kind);
      uow.run(() => {
        spaces.add(space);
        // a mind map starts with its centre (its words the board's name); a causal loop diagram with its chart only
        const first: ElementInput[] = kind === "mindmap"
          ? [buildMindNode({ id: deps.newId(), text: name, parent: null, order: orderBetween(null, null) })]
          : kind === "loops"
            ? [buildLoopChart({ id: deps.newId() })]
            : [];
        if (first.length) {
          deps.elements.apply(space.id, {
            upserts: first.map((input) => ({ input, version: 1 })), deletes: [], conflicts: [],
            versions: Object.fromEntries(first.map((e) => [e.id, 1])),
          }, now);
        }
      });
      return space;
    },

    update(id, patch) {
      const now = deps.now();
      return uow.run(() => {
        const current = spaces.get(id);
        if (!current) return undefined;
        if (patch.groupId && !deps.groups.exists(patch.groupId)) throw new DomainError("group_not_found");
        const { space, changesSpace } = changeSpace(current, patch, now);
        spaces.save(space);
        if (changesSpace) spaces.bumpRevision(id);
        return space;
      });
    },

    delete(id) {
      const now = deps.now();
      return uow.run(() => {
        if (!spaces.remove(id, now)) return false;
        deps.elements.removeAllInSpace(id, now);
        return true;
      });
    },
  };
}
