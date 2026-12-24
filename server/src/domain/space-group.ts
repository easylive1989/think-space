import type { SpaceGroupRecord } from "@think/shared";

/**
 * The SpaceGroup aggregate: a section of the bookshelf. A space sits in at most one group and groups do not nest.
 * Deleting a group leaves its spaces ungrouped, unchanged otherwise. Only the owner sees groups.
 */
export type SpaceGroup = SpaceGroupRecord;

export const newGroup = (id: string, name: string, now: number): SpaceGroup =>
  ({ id, name, createdAt: now, updatedAt: now });

export const renameGroup = (group: SpaceGroup, name: string, now: number): SpaceGroup =>
  ({ ...group, name, updatedAt: now });
