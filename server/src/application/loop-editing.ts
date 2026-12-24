import { z } from "zod";
import {
  DraftError, DIAGRAM_COLORS, LOOP_ADD_LINKS_MAX, LOOP_CHANGE_MAX, LOOP_NAME_MAX, LOOP_PASTE_MAX, LOOP_SIGNS, LOOP_TEXT_MAX, LOOPS_MAX,
  loopReadingLoops, loopWords,
  type LoopDraft, type LoopItemChange, type LoopLinkData,
} from "@think/shared";

/**
 * Changing a causal loop diagram without its page, as AI 生成 (agent-tools/loop-agent.ts) and the Claude connector
 * (mcp/write-tools.ts) do it: the same inputs, on LoopDraft (shared/src/loop-draft.ts).
 */

const id = z.string().min(1).max(100);
// (a little more than the draft takes, so that one too long is told why in its words, not the schema's)
const text = z.string().min(1).max(LOOP_TEXT_MAX * 2);
const SIGNS = "+ 同向（原因變多，結果跟著變多；原因變少，結果跟著變少）、- 反向（原因變多，結果變少；原因變少，結果變多）";
const WORDS = "一個會變多變少的量，用中性的名詞（例如「閱讀量」「壓力」「庫存」），不是動作或事件";

const LOOP_VARIABLE = z.object({
  text: text.describe(`變數的字：${WORDS}；最多 ${LOOP_TEXT_MAX} 字，可以寫提及 [[id|名稱]]。和圖上已有的變數一樣是錯誤：要連到它用它的 id`),
  ref: z.string().min(1).max(100).optional().describe("給這個新變數的名字：links 用它，回傳時對到它的 id"),
  color: z.enum(DIAGRAM_COLORS).optional().describe("底色；沒給是無底色"),
});
const LOOP_LINK = z.object({
  from: id.describe("原因（讀到的變數 id，或這次 variables 的 ref）"),
  to: id.describe("結果"),
  sign: z.enum(LOOP_SIGNS).optional().describe(`${SIGNS}；沒給是 +`),
  delay: z.boolean().optional().describe("效果要過一段時間才出現時給 true"),
});

export const LOOP_ADD = {
  variables: z.array(LOOP_VARIABLE).max(LOOP_PASTE_MAX).optional().describe(`要加的變數，照順序；一次最多 ${LOOP_PASTE_MAX} 個`),
  links: z.array(LOOP_LINK).max(LOOP_ADD_LINKS_MAX).optional().describe(`要加的連線（從原因到結果）；一次最多 ${LOOP_ADD_LINKS_MAX} 條`),
  mermaid: z.string().min(1).max(200_000).optional()
    .describe("或者整段用 Mermaid 的 flowchart 寫，第一行是 flowchart LR，線上寫 + 或 −，延遲的加「延遲」"
      + "（例如 \"flowchart LR\\n  A[閱讀量] -->|\\\"+\\\"| B[想法]\\n  B -->|\\\"− 延遲\\\"| C[空閒時間]\"）。"
      + "字和圖上已有的變數一樣就是那一個，已經有的連線不再加。不和 variables、links 一起給"),
};
export type LoopAddInput = z.infer<z.ZodObject<typeof LOOP_ADD>>;

const LOOP_NOTE = z.object({
  links: z.array(id).min(1).max(LOOP_PASTE_MAX).describe("這個迴路經過的每一條連線的 id（讀到的 loops 列出每個迴路的 links），順序不拘"),
  name: z.string().max(LOOP_NAME_MAX * 2).nullable().optional().describe(`迴路的名稱（一行，最多 ${LOOP_NAME_MAX} 字，短的就好，例如「成長引擎」）；"" 或 null 拿掉`),
  hidden: z.boolean().optional().describe("true 藏起圖上這個迴路的標記，false 顯示"),
});

const LOOP_CHANGE = z.object({
  id: id.describe("變數、連線或系統循環圖設定（chart）的 id"), version: z.number().int().min(0).describe("讀到的 version"),
  text: text.optional().describe("變數：新的字（不能和別的變數一樣）"),
  color: z.enum(DIAGRAM_COLORS).nullable().optional().describe("變數：底色；null 拿掉"),
  sign: z.enum(LOOP_SIGNS).optional().describe(`連線：${SIGNS}`),
  delay: z.boolean().optional().describe("連線：true 有延遲，false 沒有"),
  reverse: z.literal(true).optional().describe("連線：反過來（原因與結果對調）"),
  from: id.optional().describe("連線：改從這個變數出去（原因）"),
  to: id.optional().describe("連線：改接到這個變數（結果）"),
  loops: z.array(LOOP_NOTE).min(1).max(LOOPS_MAX).optional().describe("chart：替迴路取名字、藏起或顯示標記"),
});
export type LoopChangeInput = z.infer<typeof LOOP_CHANGE>;
export const LOOP_CHANGES = z.array(LOOP_CHANGE).min(1).max(LOOP_CHANGE_MAX);

/** what is wrong with an add as a whole, in words; undefined when it can be tried */
export function loopAddFormError(o: LoopAddInput): string | undefined {
  const listed = (o.variables?.length ?? 0) + (o.links?.length ?? 0) > 0;
  if (o.mermaid !== undefined && (o.variables !== undefined || o.links !== undefined)) {
    return "mermaid 和 variables、links 只能用一種。什麼都沒有寫入。";
  }
  if (o.mermaid === undefined && !listed) return "沒有要加的：給 variables 與 links，或 mermaid。什麼都沒有寫入。";
  return undefined;
}

/** the add on the draft (its form checked already): the variables Mermaid joined to ones there */
export function addToLoops(draft: LoopDraft, o: LoopAddInput): { ref: string; id: string }[] {
  if (o.mermaid !== undefined) return draft.paste(o.mermaid).matched;
  draft.add({ ...(o.variables ? { variables: o.variables } : {}), ...(o.links ? { links: o.links } : {}) });
  return [];
}

/** the first change without anything to change, in words; undefined when each has something */
export function emptyLoopChange(changes: readonly LoopChangeInput[]): string | undefined {
  for (const [i, c] of changes.entries()) {
    const { id: _, version: __, ...rest } = c;
    if (Object.values(rest).every((v) => v === undefined)) {
      return `第 ${i + 1} 個沒有要改的：變數給 text、color，連線給 sign、delay、reverse、from、to，chart 給 loops。什麼都沒有寫入。`;
    }
  }
  return undefined;
}

/** each change on the draft, in order; a DraftError says which one could not be made */
export function changeLoops(draft: LoopDraft, changes: readonly LoopChangeInput[]) {
  for (const [i, c] of changes.entries()) {
    const { id: changed, version, ...change } = c;
    try {
      draft.update(changed, version, change as LoopItemChange);
    } catch (err) {
      if (err instanceof DraftError) throw new DraftError(`第 ${i + 1} 個（${changed}）：${err.message}`);
      throw err;
    }
  }
}

/** what a draft added, for an answer: each variable and link with what it is, and its version after the save */
export function loopCreatedRows(draft: LoopDraft, versions: Record<string, number>) {
  const made = new Map(draft.batch().upserts.map((u) => [u.id, u]));
  return draft.created.map((c) => {
    const el = made.get(c.id)!;
    if (c.kind === "node") {
      return { id: c.id, kind: "variable", ...(c.ref !== undefined ? { ref: c.ref } : {}), text: loopWords(el.text), version: versions[c.id] };
    }
    const d = el.data as LoopLinkData;
    return { id: c.id, kind: "link", from: d.from, to: d.to, sign: d.sign, ...(d.delay ? { delay: true } : {}), version: versions[c.id] };
  });
}

/**
 * what an add did besides what it made, with versions after the save, so they can be changed next without reading
 * again: the variables Mermaid joined to ones there (`matched`), and anything else it changed
 */
export function loopChangedRows(draft: LoopDraft, matched: { ref: string; id: string }[], versions: Record<string, number>) {
  const made = new Set(draft.created.map((c) => c.id));
  const joined = new Set(matched.map((m) => m.id));
  const rows = draft.batch().upserts.filter((u) => !made.has(u.id) && !joined.has(u.id)).map((u) => ({ id: u.id, kind: u.kind, version: versions[u.id] }));
  return {
    ...(matched.length ? { matched: matched.map((m) => ({ ...m, version: versions[m.id] ?? draft.versionOf(m.id) })) } : {}),
    ...(rows.length ? { changed: rows } : {}),
  };
}

/** the loops the diagram makes once the draft is saved (their labels may change as loops come and go) */
export const loopsAfter = (draft: LoopDraft) => loopReadingLoops(draft.diagram());

/** how many variables, links and loop names some ids are: 2 個變數、1 條連線、迴路的名稱 */
export function loopCount(variables: number, links: number, chart = false): string {
  return [variables && `${variables} 個變數`, links && `${links} 條連線`, chart && "迴路的名稱"].filter(Boolean).join("、") || "0 個";
}
