import type { UnusedFile, UnusedFileRepository } from "../domain/repositories";
import { UNUSED_GRACE_MS, unusedCheckDue, unusedDueBefore } from "../domain/unused-files";
import type { UnitOfWork } from "./unit-of-work";

/** 沒用到的圖片與影片 (docs/superpowers/specs/2026-12-19-unused-images-design.md): owner only */
export interface UnusedFilesService {
  /** once a day marks what nothing uses (and lets go of what is used again); then expire */
  check(): void;
  /** removes for good what has been marked for 30 days and is still unused; how many */
  expire(): number;
  /** the marked ones, the newest mark first */
  list(): UnusedFile[];
  /** an image or video, and whether anything but an old version of an article names it; undefined: no such file */
  status(id: string): { kind: "image" | "video"; inUse: boolean } | undefined;
  /** removes it for good, unless anything but an old version of an article names it (版本歷史's 永久刪除這張圖片…) */
  remove(id: string): "removed" | "in_use" | "missing";
}

export function createUnusedFilesService(deps: {
  uow: UnitOfWork; files: UnusedFileRepository; now: () => number;
  /** removes from disk the files that went (in the background) */
  sweep?: () => Promise<void>;
}): UnusedFilesService {
  const { uow, files, now } = deps;
  const sweep = () => {
    deps.sweep?.().catch((err) => console.error("unused files: could not remove a file:", err instanceof Error ? err.message : err));
  };
  const expire = () => {
    const due = files.markedBefore(unusedDueBefore(now()));
    if (due.length === 0) return 0;
    const n = uow.run(() => files.purge(due, now()));
    if (n > 0) sweep();
    return n;
  };
  return {
    check() {
      if (unusedCheckDue(files.checkedAt(), now())) uow.run(() => files.check(now(), now() - UNUSED_GRACE_MS));
      expire();
    },
    expire,
    list: () => files.list(),
    status(id) {
      const kind = files.kindOf(id);
      return kind && { kind, inUse: files.usedNow(id) };
    },
    remove(id) {
      const result = uow.run(() => files.remove(id, now()));
      if (result === "removed") sweep();
      return result;
    },
  };
}
