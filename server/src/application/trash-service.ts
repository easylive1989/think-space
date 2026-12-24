import { isSpaceKind, TRASH_DAYS, trashExpiresAt, type TrashedNotice, type TrashItem, type TrashView } from "@think/shared";
import type { TrashRepository, UnusedFileRepository } from "../domain/repositories";
import { trashDueBefore } from "../domain/trash";
import { unusedDueBefore } from "../domain/unused-files";
import type { UnitOfWork } from "./unit-of-work";

/** The trash (垃圾桶, docs/superpowers/specs/2026-12-03-trash-design.md): owner only */
export interface TrashService {
  /** newest deleted first (what is past its 30 days is removed first), with about how many bytes it all takes */
  list(): TrashView;
  /** how many things are in it, and about how many bytes they take */
  size(): { count: number; bytes: number };
  /** what the owner is told opening something in the trash; undefined for anything else */
  notice(id: string): TrashedNotice | undefined;
  /** brings it back; undefined when it is not in the trash (an unused image or video is never brought back) */
  restore(id: string): Pick<TrashItem, "kind" | "id"> | undefined;
  /** removes it for good; false when it is not in the trash */
  purge(id: string): boolean;
  /** removes everything in it for good; how many */
  empty(): number;
  /** removes for good what has been in it for 30 days; how many */
  expire(): number;
}

/** how long a size counted is used for the same trash */
const BYTES_FOR = 10 * 60_000;

export function createTrashService(deps: {
  uow: UnitOfWork; trash: TrashRepository; now: () => number;
  /** images and videos nothing uses (docs/superpowers/specs/2026-12-19-unused-images-design.md): listed and removed here too */
  files?: UnusedFileRepository;
  /** removes from disk the files that went with what was removed (in the background) */
  sweep?: () => Promise<void>;
}): TrashService {
  const { uow, trash, now } = deps;
  const sweep = () => {
    deps.sweep?.().catch((err) => console.error("trash: could not remove a file:", err instanceof Error ? err.message : err));
  };
  const files = deps.files;
  const purge = (ids: string[], fileIds: string[] = []) => {
    if (ids.length === 0 && fileIds.length === 0) return 0;
    const n = uow.run(() => (ids.length > 0 ? trash.purge(ids, now()) : 0) + (files && fileIds.length > 0 ? files.purge(fileIds, now()) : 0));
    if (n > 0) sweep();
    return n;
  };
  const unused = () => files?.list() ?? [];
  // the size scans the whole account for each file it finds (an estimate): counted once for what the trash holds now,
  // again when that changes or after a while (what else uses the files may change), not on every look
  let counted: { key: string; at: number; bytes: number } | undefined;
  const bytesOf = (entries: { id: string; deletedAt: number }[], marked: { bytes: number }[]) => {
    const own = marked.reduce((sum, f) => sum + f.bytes, 0);
    if (entries.length === 0) return own;
    const key = entries.map((e) => `${e.id}:${e.deletedAt}`).join(",");
    if (!counted || counted.key !== key || now() - counted.at > BYTES_FOR) counted = { key, at: now(), bytes: trash.bytes() };
    return counted.bytes + own;
  };
  // what is past its 30 days is gone even before the hourly run gets to it: never listed, never restored
  const due = () => purge(trash.deletedBefore(trashDueBefore(now())), files?.markedBefore(unusedDueBefore(now())) ?? []);

  return {
    list() {
      due();
      const entries = trash.list();
      const marked = unused();
      const items = [
        ...entries.map((e): TrashItem => ({
          kind: e.kind, id: e.id, title: e.title,
          ...(e.kind === "space" && isSpaceKind(e.boardKind) ? { boardKind: e.boardKind } : {}),
          ...(e.place ? { place: e.place } : {}), ...(e.placeGone ? { placeGone: true as const } : {}),
          deletedAt: e.deletedAt, expiresAt: trashExpiresAt(e.deletedAt),
        })),
        ...marked.map((f): TrashItem => ({
          kind: f.kind, id: f.id, title: "", deletedAt: f.since, expiresAt: trashExpiresAt(f.since), bytes: f.bytes,
          ...(f.width !== undefined && f.height !== undefined ? { width: f.width, height: f.height } : {}),
          ...(f.format ? { format: f.format } : {}),
        })),
      ].sort((a, b) => b.deletedAt - a.deletedAt || a.id.localeCompare(b.id));
      return { items, bytes: bytesOf(entries, marked), days: TRASH_DAYS };
    },

    size() {
      due();
      const entries = trash.list();
      const marked = unused();
      return { count: entries.length + marked.length, bytes: bytesOf(entries, marked) };
    },

    notice(id) {
      due();
      const found = trash.find(id);
      return found && { kind: found.kind, deletedAt: found.deletedAt, expiresAt: trashExpiresAt(found.deletedAt) };
    },

    restore: (id) => { due(); return uow.run(() => trash.restore(id, now())); },

    purge: (id) => (trash.find(id) ? purge([id]) : purge([], unused().some((f) => f.id === id) ? [id] : [])) > 0,

    empty: () => purge(trash.list().map((e) => e.id), unused().map((f) => f.id)),

    expire() {
      const n = due();
      // what an earlier run could not remove from disk is tried again
      if (n === 0) sweep();
      return n;
    },
  };
}
