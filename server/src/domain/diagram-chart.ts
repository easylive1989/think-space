import type { SaveBatch } from "@think/shared";
import { DomainError, type DomainErrorCode } from "./errors";

/**
 * A diagram's chart (the element its settings are on: a causal loop diagram's) kept through a save: never
 * deleted nor made into another kind under its id; no second one comes in, while one lost from old data may come back.
 * `charts`: the live chart (two only if old data had them). Throws DomainError(`code`).
 */
export function checkChartKept(charts: readonly string[], batch: SaveBatch, code: DomainErrorCode): void {
  if (batch.deletes.some((id) => charts.includes(id))) throw new DomainError(code);
  // nor turned into something else under its id (a node, a link): that too would leave the diagram without its settings
  if (batch.upserts.some((u) => charts.includes(u.id) && u.kind !== "chart")) throw new DomainError(code);
  const added = batch.upserts.filter((u) => u.kind === "chart" && !charts.includes(u.id));
  if (added.length > (charts.length === 0 ? 1 : 0)) throw new DomainError(code);
}
