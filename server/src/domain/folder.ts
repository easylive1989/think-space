import type { FolderColor, FolderIconName, FolderRecord } from "@think/shared";
import { DomainError } from "./errors";
import { wouldLoop } from "./folder-loop";

/**
 * The Folder aggregate: a folder in the reading area's tree. Folders nest without limit, never inside themselves,
 * and are deleted only when nothing lives in them.
 */
export type Folder = FolderRecord;

/** position: its place among the top folders (nextTopPosition); none below a folder */
export const newFolder = (id: string, name: string, parentId: string | undefined, now: number, position?: number): Folder =>
  ({ id, name, ...(parentId ? { parentId } : position === undefined ? {} : { position }), createdAt: now, updatedAt: now });

export const renameFolder = (folder: Folder, name: string, now: number): Folder => ({ ...folder, name, updatedAt: now });

/** color null: none again */
export function colorFolder(folder: Folder, color: FolderColor | null, now: number): Folder {
  const { color: _, ...rest } = folder;
  return { ...rest, ...(color ? { color } : {}), updatedAt: now };
}

/** icon null: the usual folder again */
export function iconFolder(folder: Folder, icon: FolderIconName | null, now: number): Folder {
  const { icon: _, ...rest } = folder;
  return { ...rest, ...(icon ? { icon } : {}), updatedAt: now };
}

/** the folder each folder is in; one at the top has none */
function parentsOf(all: ReadonlyMap<string, Folder>): Map<string, string> {
  const parents = new Map<string, string>();
  for (const [id, f] of all) if (f.parentId) parents.set(id, f.parentId);
  return parents;
}

/**
 * parentId null: to the top, where a folder coming from below takes `topPosition` (after every other top folder) and
 * one already there keeps its place; below a folder it has none. Throws DomainError("folder_cycle") for a move into
 * the folder itself or below it
 */
export function moveFolder(folder: Folder, parentId: string | null, all: ReadonlyMap<string, Folder>, now: number, topPosition?: number): Folder {
  if (parentId && wouldLoop(folder.id, parentId, parentsOf(all))) throw new DomainError("folder_cycle");
  const { parentId: _, position: __, ...rest } = folder;
  const position = parentId ? undefined : !folder.parentId ? folder.position : topPosition;
  return { ...rest, ...(parentId ? { parentId } : {}), ...(position === undefined ? {} : { position }), updatedAt: now };
}

/** where a folder new at the top goes: after every other top folder */
export function nextTopPosition(folders: readonly Folder[]): number {
  let next = 0;
  for (const f of folders) if (!f.parentId && f.position !== undefined) next = Math.max(next, f.position + 1);
  return next;
}

/**
 * The top folders numbered in the order the owner set (their updatedAt kept: the order is the tree's, not theirs).
 * Throws DomainError("folder_order_changed") unless `ids` are exactly the top folders now, each once: one was added,
 * deleted or moved meanwhile
 */
export function orderTopFolders(top: readonly Folder[], ids: readonly string[]): Folder[] {
  const byId = new Map(top.map((f) => [f.id, f]));
  if (ids.length !== byId.size || new Set(ids).size !== ids.length || ids.some((id) => !byId.has(id))) {
    throw new DomainError("folder_order_changed");
  }
  return ids.map((id, position) => ({ ...byId.get(id)!, position }));
}

/** the folder's names from the top, joined with " / "; "" for none. A missing parent ends it; a loop is cut short */
export function folderPath(id: string | undefined, all: ReadonlyMap<string, Folder>): string {
  const names: string[] = [];
  const seen = new Set<string>();
  for (let f = id ? all.get(id) : undefined; f && !seen.has(f.id); f = f.parentId ? all.get(f.parentId) : undefined) {
    seen.add(f.id);
    names.unshift(f.name);
  }
  return names.join(" / ");
}
