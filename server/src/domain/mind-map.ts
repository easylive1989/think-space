import { mindNodeData, type SaveBatch } from "@think/shared";
import { DomainError } from "./errors";

/**
 * A mind map's rules for a save (shared/src/mind-map.ts has its nodes): it keeps its one centre, the node without a
 * parent, which is never deleted nor hung from another; no other node becomes one. `roots`: the live centre (two only
 * if old data had them). Whether a parent is still there is not checked: a node whose parent is gone is drawn under
 * the centre (mindTree), as when two tabs delete and add at once. Throws DomainError("invalid_mind_map").
 */
export function checkMindSave(roots: readonly string[], batch: SaveBatch): void {
  if (batch.deletes.some((id) => roots.includes(id))) throw new DomainError("invalid_mind_map");
  let added = 0;
  for (const u of batch.upserts) {
    const parent = mindNodeData(u.data)?.parent;
    if (roots.includes(u.id)) {
      if (parent !== null) throw new DomainError("invalid_mind_map");
    } else if (parent === null && (roots.length > 0 || ++added > 1)) {
      throw new DomainError("invalid_mind_map");
    }
  }
}
