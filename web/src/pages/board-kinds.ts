import type { ElementSummary, SearchResult, SpaceKind, SpaceRecord } from "@think/shared";

/** a board's kind as this tab last heard it: "free" is a free board (no kind) */
export type BoardKindHint = SpaceKind | "free";

/**
 * What kind each board is, from what this tab has already read (the board list, search, mentions and board cards): opening one of them starts loading its editor while its elements are read. Only a hint: what the board
 * itself says when it is read is what is drawn.
 */
const kinds = new Map<string, BoardKindHint>();
const MAX = 2_000;

export function noteBoardKind(id: string, kind: SpaceKind | undefined): void {
  kinds.delete(id);
  kinds.set(id, kind ?? "free");
  if (kinds.size > MAX) kinds.delete(kinds.keys().next().value!);
}

export const boardKindHint = (id: string): BoardKindHint | undefined => kinds.get(id);

export function noteSpaces(spaces: readonly Pick<SpaceRecord, "id" | "kind">[]): void {
  for (const s of spaces) noteBoardKind(s.id, s.kind);
}

/** a summary of a board, or of something on one, says what kind of board that is */
export function noteSummaries(summaries: readonly ElementSummary[]): void {
  for (const s of summaries) if (s.status === "ok" && "spaceId" in s) noteBoardKind(s.spaceId, s.boardKind);
}

export function noteSearch(result: SearchResult): void {
  for (const s of result.spaces) noteBoardKind(s.id, s.kind);
  noteSummaries(result.elements.map((hit) => hit.element));
}
