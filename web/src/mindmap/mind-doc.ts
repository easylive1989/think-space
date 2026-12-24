import { mindTree, type MindNode, type MindTree } from "@think/shared";
import { compose as composeItems, createElementDoc, type ElementDoc, type Local } from "../diagram/element-doc";
import type { Change } from "./tree-ops";

/**
 * A mind map as this tab has it (diagram/element-doc.ts): its nodes (deleted ones too, for the save queue), each with
 * this tab's version of it, and what 復原 and 重做 undo and redo; `tree()` is the map as drawn.
 */
export type LocalNode = Local<MindNode>;

export interface MindDoc extends ElementDoc<MindNode, MindTree<LocalNode> | null> {
  /** the map as drawn; null only when there is no node at all */
  tree(): MindTree<LocalNode> | null;
}

const plain = (n: MindNode): MindNode => ({ id: n.id, text: n.text, data: n.data });

/** a node's words and data (a mind map has nodes alone: what kind an element says it is does not count) */
export function sameNode(a: MindNode | null, b: MindNode | null): boolean {
  if (a === null || b === null) return a === b;
  return a.id === b.id && a.text === b.text && JSON.stringify(a.data) === JSON.stringify(b.data);
}

/** one change per node: from how it was before the first to how it is after the last; nothing for a node left as it was */
export const compose = (changes: readonly Change[]): Change[] => composeItems(changes, sameNode);

export function createMindDoc(initial: readonly MindNode[]): MindDoc {
  const doc = createElementDoc<MindNode, MindTree<LocalNode> | null>(initial, (live) => mindTree(live), { plain, same: sameNode });
  return { ...doc, tree: doc.structure };
}
