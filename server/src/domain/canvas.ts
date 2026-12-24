import type { ElementConflict, ElementInput, ElementKind, ElementRecord, SaveBatch } from "@think/shared";
import { plainSticky } from "@think/shared";
import { DomainError } from "./errors";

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
 * The canvas's write rules: an element belongs to one space for good; every write bumps its version; with a base,
 * a change made to an older copy than the server's is refused instead of overwriting it; with atomic, one refusal
 * refuses the whole batch. stored holds the server's state of (at least) every id in the batch.
 * Throws DomainError("element_in_other_space") when an upsert names another space's element.
 */
/**
 * Rectangle, ellipse and plain text cards are gone (2026-11-18): one sent by a tab opened before, or by an old undo,
 * is saved as the sticky note it became, so none comes back.
 */
export function withoutCardShapes(batch: SaveBatch): SaveBatch {
  if (!batch.upserts.some((u) => u.kind === "sticky" && (u.data as { customData?: { shape?: unknown } } | null)?.customData?.shape !== undefined)) return batch;
  return { ...batch, upserts: batch.upserts.map((u) => (u.kind === "sticky" && u.data && typeof u.data === "object" ? { ...u, data: plainSticky(u.data as { customData?: unknown }) } : u)) };
}

export function planSave(spaceId: string, batch: SaveBatch, stored: ReadonlyMap<string, StoredVersion>): SavePlan {
  const conflicts: ElementConflict[] = [];
  const outdated = (id: string, existing: StoredVersion | undefined) => {
    if (!batch.base || !existing || batch.base[id] === existing.version) return false;
    conflicts.push({ id, version: existing.version, deleted: existing.deleted });
    return true;
  };
  const checkOwner = (id: string, existing: StoredVersion | undefined) => {
    if (existing && existing.spaceId !== spaceId) throw new DomainError("element_in_other_space", id);
  };

  if (batch.atomic && batch.base) {
    // all or nothing: check every element before writing any of them
    for (const input of batch.upserts) {
      checkOwner(input.id, stored.get(input.id));
      outdated(input.id, stored.get(input.id));
    }
    for (const id of batch.deletes) {
      const existing = stored.get(id);
      if (existing?.spaceId === spaceId) outdated(id, existing);
    }
    if (conflicts.length > 0) return { upserts: [], deletes: [], conflicts, versions: {} };
  }

  // later writes in the batch see the earlier ones, as they would one at a time
  const state = new Map(stored);
  const plan: SavePlan = { upserts: [], deletes: [], conflicts, versions: {} };
  for (const input of batch.upserts) {
    const existing = state.get(input.id);
    checkOwner(input.id, existing);
    if (outdated(input.id, existing)) continue;
    const version = existing ? existing.version + 1 : 1;
    state.set(input.id, { ...existing, spaceId, version, deleted: false });
    plan.upserts.push({ input, version });
    plan.versions[input.id] = version;
  }
  for (const id of batch.deletes) {
    const existing = state.get(id);
    if (existing?.spaceId !== spaceId) continue;
    if (outdated(id, existing) || existing.deleted) continue;
    const version = existing.version + 1;
    state.set(id, { ...existing, version, deleted: true });
    plan.deletes.push({ id, version });
    plan.versions[id] = version;
  }
  return plan;
}

/** a save that writes anything changes the canvas, so the space's revision moves on */
export const changesCanvas = (plan: SavePlan) => Object.keys(plan.versions).length > 0;
