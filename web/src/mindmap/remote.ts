import { mindNodesOf, type ElementRecord, type MindNode } from "@think/shared";
import { mergeRemote as mergeItems, type RemoteMerge } from "../diagram/remote";
import { sameNode, type LocalNode } from "./mind-doc";

const plain = (n: MindNode): MindNode => ({ id: n.id, text: n.text, data: n.data });

/** a mind map brought up to the server's (diagram/remote.ts): its nodes among what the server has */
export function mergeRemote(o: {
  local: readonly LocalNode[];
  server: readonly ElementRecord[];
  knownVersion: (id: string) => number | undefined;
  isUnsaved: (id: string) => boolean;
  holds?: (id: string) => boolean;
  editing?: string | null;
}): RemoteMerge<MindNode> {
  return mergeItems<MindNode>({ ...o, server: mindNodesOf(o.server), plain, same: sameNode });
}
