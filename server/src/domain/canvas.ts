import type { ElementConflict, ElementInput, ElementKind, ElementRecord, SaveBatch } from "@think/shared";
import { plainSticky } from "@think/shared";
import { DomainError } from "./errors";
import { saveVersions } from "./save-versions";

/** an element on a space's canvas (sticky, markdown card, image, embed, shape, frame, arrow...) */
export type CanvasElement = ElementRecord;

/**
 * what the server holds for an element id, live or deleted; cardId: the shared card it is a copy of (domain/shared-card),
 * or for a quote card the highlight it shows (domain/highlight-card)
 */
export interface StoredVersion { spaceId: string; version: number; deleted: boolean; cardId?: string; kind?: ElementKind; text?: string }

/** the writes a save makes, decided before any of them happen */
export interface SavePlan {
  upserts: { input: ElementInput; version: number }[];
  /** live elements of this space to soft-delete, with their version after the delete */
  deletes: { id: string; version: number }[];
  /** elements not written because the server's copy changed after the version the writer based its change on */
  conflicts: ElementConflict[];
  /** new version of every element written */
  versions: Record<string, number>;
}

/**
 * Rectangle, ellipse and plain text cards are gone (2026-11-18): one sent by a tab opened before, or by an old undo,
 * is saved as the sticky note it became, so none comes back.
 */
export function withoutCardShapes(batch: SaveBatch): SaveBatch {
  if (!batch.upserts.some((u) => u.kind === "sticky" && (u.data as { customData?: { shape?: unknown } } | null)?.customData?.shape !== undefined)) return batch;
  return { ...batch, upserts: batch.upserts.map((u) => (u.kind === "sticky" && u.data && typeof u.data === "object" ? { ...u, data: plainSticky(u.data as { customData?: unknown }) } : u)) };
}

/**
 * The canvas's write rules: an element belongs to one space for good; every write bumps its version; with a base,
 * a change made to an older copy than the server's is refused instead of overwriting it; with atomic, one refusal
 * refuses the whole batch. stored holds the server's state of (at least) every id in the batch. Which are written, and
 * as which version, is proved (save-versions.ts).
 * Throws DomainError("element_in_other_space") when an upsert names another space's element.
 */
export function planSave(spaceId: string, batch: SaveBatch, stored: ReadonlyMap<string, StoredVersion>): SavePlan {
  const ids = [...batch.upserts.map((u) => u.id), ...batch.deletes];
  const upserts = batch.upserts.length;
  const versions = new Map<string, number>();
  const gone = new Set<string>();
  ids.forEach((id, i) => {
    const existing = stored.get(id);
    if (!existing) return;
    // another space's element: never written; one to delete is no element of this space, so there is nothing to delete
    if (existing.spaceId !== spaceId) {
      if (i < upserts) throw new DomainError("element_in_other_space", id);
      return;
    }
    versions.set(id, existing.version);
    if (existing.deleted) gone.add(id);
  });
  const base = new Map(Object.entries(batch.base ?? {}));
  const answers = saveVersions(ids, upserts, versions, gone, base, batch.base !== undefined, batch.atomic === true && batch.base !== undefined);
  const plan: SavePlan = { upserts: [], deletes: [], conflicts: [], versions: {} };
  answers.forEach((version, i) => {
    const id = ids[i]!;
    if (version < 0) plan.conflicts.push({ id, version: versions.get(id)!, deleted: gone.has(id) });
    if (version <= 0) return;
    if (i < upserts) plan.upserts.push({ input: batch.upserts[i]!, version });
    else plan.deletes.push({ id, version });
    plan.versions[id] = version;
  });
  return plan;
}

/** a save that writes anything changes the canvas, so the space's revision moves on */
export const changesCanvas = (plan: SavePlan) => Object.keys(plan.versions).length > 0;
