import type { SpaceGroupRecord, SpaceRecord } from "@think/shared";
import { compareNames } from "../i18n/format";

export const UNGROUPED = "ungrouped";

export interface ShelfSection<S extends SpaceRecord = SpaceRecord> {
  /** the group's id, or UNGROUPED */
  key: string;
  /** null for the ungrouped section */
  group: SpaceGroupRecord | null;
  spaces: S[];
}


/**
 * The owner's bookshelf's sections: groups by name, then the ungrouped spaces; spaces keep the order they came in.
 * Without groups it is one untitled section. Empty sections are there to drop spaces into.
 */
export function shelfSections<S extends SpaceRecord>(spaces: S[], groups: SpaceGroupRecord[]): ShelfSection<S>[] {
  const known = new Set(groups.map((g) => g.id));
  const ungrouped = spaces.filter((s) => !s.groupId || !known.has(s.groupId));
  if (groups.length === 0) return [{ key: UNGROUPED, group: null, spaces: ungrouped }];
  const sections: ShelfSection<S>[] = [...groups].sort((a, b) => compareNames(a.name, b.name))
    .map((group) => ({ key: group.id, group, spaces: spaces.filter((s) => s.groupId === group.id) }));
  sections.push({ key: UNGROUPED, group: null, spaces: ungrouped });
  return sections;
}
