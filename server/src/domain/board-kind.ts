import type { ElementInput, SaveBatch, SpaceKind } from "@think/shared";
import { DomainError } from "./errors";

const DIAGRAM_KINDS: ReadonlySet<string> = new Set(["node", "link", "chart"]);

/**
 * What each kind of board holds (2026-11-26): a free board (no kind) what Excalidraw draws, a mind map only its own
 * nodes, a causal loop diagram only its nodes, links and chart. A board's kind is chosen when it is made and never changes, so
 * nothing of one kind ever lands on another.
 */
export function fitsBoard(boardKind: SpaceKind | undefined, el: Pick<ElementInput, "kind" | "data">): boolean {
  const type = (el.data as { type?: unknown } | null)?.type;
  if (boardKind === "mindmap") return el.kind === "node" && type === "mind";
  if (boardKind === "loops") return DIAGRAM_KINDS.has(el.kind) && type === "loop";
  return !DIAGRAM_KINDS.has(el.kind);
}

/** throws DomainError("wrong_board_kind") when a batch would put anything on a board that it does not hold */
export function checkBoardKind(boardKind: SpaceKind | undefined, batch: SaveBatch): void {
  if (!batch.upserts.every((u) => fitsBoard(boardKind, u))) throw new DomainError("wrong_board_kind");
}
