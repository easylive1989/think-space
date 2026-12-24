import type { SpaceKind, SpaceListItem, SpaceRecord } from "@think/shared";
import type { Viewer } from "./viewer";

/**
 * The Space aggregate: one topic's whiteboard. Its canvas (elements) belongs to it and is deleted
 * with it; its group is only where it sits on the bookshelf.
 */
export type Space = SpaceRecord;

/** coverFileId: null removes the cover; groupId: null takes the space out of its group */
export interface SpacePatch { name?: string; coverFileId?: string | null; groupId?: string | null }

export interface SpaceChange {
  space: Space;
  /** false when only the group changed: updatedAt and the canvas revision stay as they were */
  changesSpace: boolean;
}

/** kind: what the board is (absent: a free board), for good */
export const newSpace = (id: string, name: string, now: number, kind?: SpaceKind): Space =>
  ({ id, name, ...(kind ? { kind } : {}), createdAt: now, updatedAt: now });

export function changeSpace(current: Space, patch: SpacePatch, now: number): SpaceChange {
  const cover = patch.coverFileId === undefined ? current.coverFileId ?? null : patch.coverFileId;
  const group = patch.groupId === undefined ? current.groupId ?? null : patch.groupId;
  const name = patch.name ?? current.name;
  // moving between groups only rearranges the bookshelf; the space and its canvas are unchanged
  // (compared by value: a client may send the name unchanged)
  const changesSpace = !(name === current.name && cover === (current.coverFileId ?? null));
  return {
    changesSpace,
    space: {
      id: current.id, name, ...(current.kind ? { kind: current.kind } : {}), ...(cover ? { coverFileId: cover } : {}), ...(group ? { groupId: group } : {}),
      createdAt: current.createdAt, updatedAt: changesSpace ? now : current.updatedAt,
    },
  };
}

/** the space on the bookshelf: edited when it last changed, or anything on its canvas did (undefined: nothing ever) */
export const listedSpace = (space: Space, canvasChangedAt?: number): SpaceListItem =>
  ({ ...space, editedAt: Math.max(space.updatedAt, canvasChangedAt ?? 0) });

/** a visitor is sent one canvas, not the bookshelf: the group it sits in is the owner's business */
export function spaceSeenBy(viewer: Viewer, space: Space): Space {
  if (viewer === "owner") return space;
  const { groupId: _, ...seen } = space;
  return seen;
}
