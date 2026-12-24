import { z } from "zod";
import {
  DraftError, FOLDER_COLORS, MIND_ADD_MAX, MIND_CHANGE_MAX, MIND_TEXT_MAX, type MindDraft, type MindDraftNode, type MindNodeChange,
} from "@think/shared";

/**
 * Changing a mind map without its page, as AI 生成 (agent-tools/mind-agent.ts) and the Claude connector
 * (mcp/write-tools.ts) do it: the same inputs, on MindDraft (shared/src/mind-draft.ts).
 */

const nodeId = z.string().min(1).max(100);
const words = z.string().min(1).max(MIND_TEXT_MAX);

/** a branch to add: its words, a name for it (ref), and the nodes under it */
const MIND_NODE: z.ZodType<MindDraftNode> = z.lazy(() => z.object({
  text: words.describe("節點的字（短：一個概念）"),
  ref: z.string().min(1).max(100).optional().describe("給這個新節點的名字，回傳時對到它的 id"),
  children: z.array(MIND_NODE).max(MIND_ADD_MAX).optional().describe("它底下的子節點，照順序"),
}));

export const MIND_ADD = {
  parent: nodeId.describe("加在這個節點底下（讀到的 id）"),
  after: nodeId.nullable().optional().describe("放在 parent 的這個子節點後面；null 放在最前面；沒給放最後"),
  nodes: z.array(MIND_NODE).min(1).max(MIND_ADD_MAX).describe(`要加的分支，照順序；一次最多 ${MIND_ADD_MAX} 個節點（含子節點）`),
};

const MIND_CHANGE = z.object({
  id: nodeId, version: z.number().int().min(0).describe("讀到的 version"),
  text: words.optional().describe("新的字（讀的時候沒給 full，長的字是截斷的；不改字就不要給）"),
  parent: nodeId.optional().describe("搬到這個節點底下（連它底下的分支一起）"),
  after: nodeId.nullable().optional().describe("放在新的（或原本的）父節點的這個子節點後面；null 放在最前面；搬到別的節點底下又沒給 after 放最後（parent 是原本的父節點又沒給 after 不動）"),
  color: z.enum(FOLDER_COLORS).nullable().optional().describe("主分支（中心底下那一層）的顏色；null 拿掉"),
  folded: z.boolean().optional().describe("收合（只有有子節點的可以）"),
  layout: z.enum(["right", "radial", "balanced"]).optional().describe("只有中心：right 全部往右長，radial 主分支散在中心四周（像手畫的大心智圖，節點多時最省空間），balanced 左右兩邊"),
});
export type MindChangeInput = z.infer<typeof MIND_CHANGE>;
export const MIND_CHANGES = z.array(MIND_CHANGE).min(1).max(MIND_CHANGE_MAX);

/** the first change without anything to change, in words; undefined when each has something */
export function emptyChange(changes: readonly MindChangeInput[]): string | undefined {
  for (const [i, c] of changes.entries()) {
    const { id: _, version: __, ...rest } = c;
    if (Object.values(rest).every((v) => v === undefined)) return `第 ${i + 1} 個沒有要改的：給 text、parent、after、color、folded 或 layout。什麼都沒有寫入。`;
  }
  return undefined;
}

/** each change on the draft, in order; a DraftError says which one could not be made */
export function changeNodes(draft: MindDraft, changes: readonly MindChangeInput[]) {
  for (const [i, c] of changes.entries()) {
    const { id, version, ...change } = c;
    try {
      draft.update(id, version, change as MindNodeChange);
    } catch (err) {
      if (err instanceof DraftError) throw new DraftError(`第 ${i + 1} 個（${id}）：${err.message}`);
      throw err;
    }
  }
}
