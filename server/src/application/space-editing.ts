import { z } from "zod";
import {
  CARD_TITLE_MAX, CONTAINER_SHAPES, FILL_COLORS, findLibraryItem, libraryItemsOf, MAX_LINE_POINTS, MAX_NATIVE_TEXT, SpaceDraft, STROKE_COLORS, type ElementRecord, type HighlightRecord,
} from "@think/shared";

/**
 * Adding to and changing a whiteboard, as the Claude connector (mcp/write-tools.ts) and AI 生成 (agent-tools/
 * space-agent.ts) both do it: the items they add (one schema), where those without a place go, and how one element is
 * changed. Everything is done on a SpaceDraft, written at once by the caller.
 */

/* the shapes of what add_to_space adds */
export const ref = z.string().min(1).max(100).optional().describe("自己取的暫時名稱，同一次的 arrow 的 from／to、frame 可以用它");
/** as far as the site's own canvas positions go (http/validation.ts) */
export const coordinate = z.number().finite().min(-1e7).max(1e7);
export const at = {
  x: coordinate.optional().describe("左上角在白板上的 x（白板座標，不是框裡的相對位置）；x、y 都沒給就排在白板內容的右邊"),
  y: coordinate.optional().describe("左上角在白板上的 y"),
};
export const size = {
  width: z.number().finite().min(20).max(5000).optional(),
  height: z.number().finite().min(20).max(5000).optional(),
};
export const color = z.string().regex(/^(#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|transparent)$/).optional()
  .describe("底色，例如 #fff59d（黃）、#caffbf（綠）、#a0c4ff（藍）、#ffadad（紅）、#ffd6a5（橘）");
const inFrame = z.string().min(1).max(100).optional()
  .describe("放進哪個框：這次的 ref 或既有框的 id；要給 x、y（白板座標，落在框的範圍裡，框外的部分會被框切掉）");
export const text = z.string().max(20_000);
/** a sticky note's title: one line of plain text, shown bold above its text and as its name where it is mentioned */
export const cardTitleInput = z.string().max(CARD_TITLE_MAX)
  .describe(`便利貼的標題：一行純文字（最多 ${CARD_TITLE_MAX} 字），粗體顯示在內文上面，[[ 提及時只顯示標題；空字串拿掉`);
export const stroke = z.enum(Object.keys(STROKE_COLORS) as [string, ...string[]]).optional().describe("線與字的顏色（預設 black）");
export const fill = z.enum(Object.keys(FILL_COLORS) as [string, ...string[]]).optional().describe("底色（沒給是透明）");
export const points = z.array(z.tuple([coordinate, coordinate])).min(2).max(MAX_LINE_POINTS).describe("白板座標的點 [[x, y], …]，至少 2 點");
export const nativeText = z.string().max(MAX_NATIVE_TEXT);
export const ITEM = z.discriminatedUnion("type", [
  z.object({ type: z.literal("sticky"), ref, title: cardTitleInput.optional(), text, ...at, ...size, color, frame: inFrame }).describe("便利貼（預設 200×200）；text 是 markdown（標題、清單、引用、粗體、連結），換行照樣換行"),
  z.object({ type: z.literal("frame"), ref, name: z.string().max(200), ...at, width: size.width, height: size.height }).describe("框（預設 800×600）"),
  z.object({
    type: z.literal("embed"), ref, url: z.string().min(1).max(2000), title: z.string().max(200).optional(), ...at, ...size, frame: inFrame,
  }).describe("嵌入網頁或 YouTube 影片"),
  z.object({
    type: z.literal("arrow"), ref, from: z.string().min(1).max(100), to: z.string().min(1).max(100),
    label: nativeText.optional().describe("箭頭上的字"), stroke,
  }).describe("箭頭，從 from 指到 to（這次的 ref 或白板上既有元素的 id：卡片、圖形、文字、圖片；不能是框、線、箭頭），兩端綁著、跟著移動"),
  z.object({
    type: z.literal("shape"), ref, shape: z.enum(CONTAINER_SHAPES as [string, ...string[]]), ...at, ...size, stroke, fill,
    label: nativeText.optional().describe("圖形裡置中的字（和畫布上雙擊圖形打字一樣）"), frame: inFrame,
  }).describe("Excalidraw 的矩形、菱形、橢圓（預設 160×100）"),
  z.object({
    type: z.literal("text"), ref, text: nativeText, ...at, fontSize: z.number().finite().min(8).max(200).optional().describe("字級（預設 20）"),
    color: stroke, frame: inFrame,
  }).describe("Excalidraw 的獨立文字（不進搜尋；要搜得到用便利貼）"),
  z.object({
    type: z.literal("line"), ref, points, arrowhead: z.enum(["none", "end", "both"]).optional().describe("none（預設）、end、both"), stroke, frame: inFrame,
  }).describe("不接任何東西的直線或折線（有箭頭就是沒綁的箭頭）"),
  z.object({ type: z.literal("draw"), ref, points, stroke, frame: inFrame }).describe("手繪線"),
  z.object({
    type: z.literal("image"), ref, image: z.string().min(1).max(100).describe("upload_image 給的 id"), title: z.string().max(200).optional(),
    ...at, ...size, frame: inFrame,
  }).describe("圖片（先用 upload_image 上傳）；沒給大小照圖片比例，長邊 800"),
  z.object({
    type: z.literal("page"), ref, page: z.string().min(1).max(100).describe("upload_page 給的 id"),
    title: z.string().max(200).optional().describe("卡片上的名稱（預設是互動頁的名稱）"),
    cover: z.string().min(1).max(100).optional().describe("開始之前顯示的圖片（upload_image 給的 id）"), ...at, ...size, frame: inFrame,
  }).describe("互動頁（先用 upload_page 上傳）：一張卡，按「開始」才載入頁面（預設 640×420）"),
  z.object({
    type: z.literal("highlight"), ref, highlight: z.string().min(1).max(100).describe("畫線的 id（add_highlights、list_highlights 給的）"), ...at, frame: inFrame,
  }).describe("畫線卡：一條畫線（書裡劃的句子與出處），寬 280；一條畫線在一個白板只放一張"),
  z.object({
    type: z.literal("library"), ref, item: z.string().min(1).max(200).describe("素材的 id（list_library 給的）或完整名稱"), ...at, frame: inFrame,
  }).describe("素材庫的一個素材，照原本的大小放（x、y 是它的左上角），放上去是一組原生圖形；箭頭接到它時接在它最大的形狀上"),
]);
export type Item = z.infer<typeof ITEM>;

/** between what a space holds and what is added beside it, and between the things added */
const GAP = 80;
const STACK_GAP = 40;
const FRAME_SIZE = { width: 800, height: 600 };

/** what the items refer to besides the space: the owner's library, images and 互動頁 uploaded before */
export interface ItemSources {
  libraryItems(): unknown[];
  /** an uploaded image's size; undefined when there is none */
  imageMeta?(id: string): { width: number; height: number } | undefined;
  /** an uploaded 互動頁's name; undefined when there is none */
  pageInfo?(id: string): { title: string } | undefined;
  /** a highlight and what its cards name it by; undefined when there is none (or highlights cannot be placed here) */
  highlight?(id: string): { highlight: HighlightRecord; label: string } | undefined;
}

/** an image placed without a size: its own shape, its longer side this long */
const IMAGE_EDGE = 800;

export interface Created { ref?: string; id: string; kind: Item["type"]; item?: string; ids?: string[] }

/**
 * Adds the items to the draft, in order (an arrow's ends and a thing's frame may be the batch's own refs); those
 * without x and y go beside what the space holds. An error names the item and nothing is to be written.
 */
export function addItems(draft: SpaceDraft, existing: ElementRecord[], items: Item[], deps: ItemSources): { created: Created[]; later: Set<string>; units: Map<string, string[]> } | { error: string } {
  const fail = (error: string) => ({ error });
  const refs = new Map<string, string>();
  const idOf = (v: string) => refs.get(v) ?? v;
  const placeLater = new Set<string>();
  const created: { ref?: string; id: string; kind: Item["type"]; item?: string; ids?: string[] }[] = [];
  /** what was placed from the library, by the first of its elements: all of them, moved as one */
  const units = new Map<string, string[]>();
  let library: ReturnType<typeof libraryItemsOf> | undefined;
  const noAnchor = new Set<string>();
  for (const [i, item] of items.entries()) {
    const where = `第 ${i + 1} 項（${item.type}）`;
    if (item.ref !== undefined && (refs.has(item.ref) || noAnchor.has(item.ref))) return fail(`${where}：ref「${item.ref}」重複了，什麼都沒有寫入。`);
    let id: string;
    if (item.type === "arrow") {
      // as on the canvas: an arrow joins cards, embeds and shapes, not frames or other arrows
      for (const end of [item.from, item.to]) {
        if (noAnchor.has(end)) return fail(`${where}：素材「${end}」只有線條，沒有箭頭可以接的形狀，什麼都沒有寫入。`);
      }
      for (const end of [idOf(item.from), idOf(item.to)]) {
        const kind = draft.get(end).kind;
        const d = draft.get(end).data as { type?: string; containerId?: string | null };
        if (kind === "frame" || d.type === "arrow" || d.type === "line" || d.type === "freedraw" || (d.type === "text" && d.containerId)) {
          return fail(`${where}：箭頭不能接在框、線、箭頭或圖形裡的字上，什麼都沒有寫入。`);
        }
      }
      id = draft.addArrow(idOf(item.from), idOf(item.to), { label: item.label, stroke: item.stroke });
    } else {
      if (item.type === "line" || item.type === "draw") {
        const frame = item.frame === undefined ? null : idOf(item.frame);
        if (frame !== null && placeLater.has(frame)) return fail(`${where}：放進框的東西和那個框都要給 x、y，什麼都沒有寫入。`);
        id = item.type === "line"
          ? draft.addLine({ points: item.points as [number, number][], arrowhead: item.arrowhead, stroke: item.stroke, frame })
          : draft.addDraw({ points: item.points as [number, number][], stroke: item.stroke, frame });
        if (item.ref !== undefined) refs.set(item.ref, id);
        created.push({ ...(item.ref !== undefined ? { ref: item.ref } : {}), id, kind: item.type });
        continue;
      }
      if ((item.x === undefined) !== (item.y === undefined)) return fail(`${where}：x、y 要一起給（或都不給），什麼都沒有寫入。`);
      const auto = item.x === undefined;
      const frame = item.type === "frame" ? undefined : item.frame === undefined ? undefined : idOf(item.frame);
      if (frame !== undefined && (auto || placeLater.has(frame))) {
        return fail(`${where}：放進框的東西和那個框都要給 x、y，什麼都沒有寫入。`);
      }
      const pos = { x: item.x ?? 0, y: item.y ?? 0 };
      if (item.type === "library") {
        library ??= libraryItemsOf(deps.libraryItems());
        const found = findLibraryItem(library, item.item);
        if (!found.item) return fail(`${where}：${found.error}，什麼都沒有寫入。`);
        const { ids, anchor } = draft.addLibraryItem(found.item, { ...pos, frame: frame ?? null });
        // an arrow to the item binds to its largest shape; one with none (lines only) has nothing an arrow can meet
        id = anchor ?? ids[0]!;
        if (item.ref !== undefined) {
          if (anchor) refs.set(item.ref, anchor);
          else noAnchor.add(item.ref);
        }
        units.set(id, ids);
        if (auto) placeLater.add(id);
        created.push({ ...(item.ref !== undefined ? { ref: item.ref } : {}), id, kind: "library", item: found.item.id, ids });
        continue;
      } else if (item.type === "frame") {
        id = draft.addFrame({ name: item.name, ...pos, width: item.width ?? FRAME_SIZE.width, height: item.height ?? FRAME_SIZE.height });
      } else if (item.type === "shape") {
        const shape = draft.addShape({
          shape: item.shape as "rectangle", ...pos, width: item.width, height: item.height, stroke: item.stroke, fill: item.fill, label: item.label, frame: frame ?? null,
        });
        id = shape.id;
        units.set(id, shape.ids);
      } else if (item.type === "text") {
        id = draft.addText({ text: item.text, ...pos, fontSize: item.fontSize, color: item.color, frame: frame ?? null });
      } else if (item.type === "image") {
        const meta = deps.imageMeta?.(item.image);
        if (!meta) return fail(`${where}：找不到圖片「${item.image}」（先用 upload_image 上傳），什麼都沒有寫入。`);
        const scale = IMAGE_EDGE / Math.max(meta.width, meta.height, 1);
        const width = item.width ?? (item.height !== undefined ? item.height * meta.width / meta.height : Math.round(meta.width * scale));
        const height = item.height ?? (item.width !== undefined ? item.width * meta.height / meta.width : Math.round(meta.height * scale));
        id = draft.addImage({ fileId: item.image, title: item.title ?? "", ...pos, width, height, frame: frame ?? null });
      } else if (item.type === "page") {
        const info = deps.pageInfo?.(item.page);
        if (!info) return fail(`${where}：找不到互動頁「${item.page}」（先用 upload_page 上傳），什麼都沒有寫入。`);
        if (item.cover !== undefined && !deps.imageMeta?.(item.cover)) return fail(`${where}：找不到圖片「${item.cover}」（先用 upload_image 上傳），什麼都沒有寫入。`);
        id = draft.addPage({
          pageId: item.page, title: item.title ?? info.title, ...(item.cover ? { cover: item.cover } : {}),
          ...pos, width: item.width, height: item.height, frame: frame ?? null,
        });
      } else if (item.type === "highlight") {
        const found = deps.highlight?.(item.highlight);
        if (!found) return fail(`${where}：找不到畫線「${item.highlight}」（用 list_highlights 或 add_highlights），什麼都沒有寫入。`);
        id = draft.addHighlight(found.highlight, found.label, { ...pos, frame: frame ?? null });
      } else if (item.type === "embed") {
        id = draft.addEmbed({ url: item.url, title: item.title ?? "", ...pos, width: item.width, height: item.height, frame: frame ?? null });
      } else {
        id = draft.addCard("sticky", { text: item.text, title: item.title, ...pos, width: item.width, height: item.height, color: item.color, frame: frame ?? null });
      }
      if (auto) placeLater.add(id);
    }
    if (item.ref !== undefined) refs.set(item.ref, id);
    created.push({ ...(item.ref !== undefined ? { ref: item.ref } : {}), id, kind: item.type });
  }
  placeBeside(draft, existing, created.map((c) => c.id), placeLater, units);
  return { created, later: placeLater, units };
}

/**
 * Changes one element (its text, label, colour, place or size; a frame's contents move with it), from the version it
 * was read at. Why not, or undefined: done
 */
export function updateElement(draft: SpaceDraft, elements: ElementRecord[], id: string, version: number,
  changes: { text?: string; title?: string; label?: string; color?: string; x?: number; y?: number; width?: number; height?: number }): string | undefined {
  const target = draft.get(id).data as { type?: string; containerId?: string | null };
  if (changes.title !== undefined && draft.get(id).kind !== "sticky") return ("只有便利貼有標題（title）；圖形與箭頭改 label。");
  if (target.type === "arrow") return ("箭頭跟著它的兩端走，不能直接改；改兩端的卡片就好。");
  if (target.type === "text" && target.containerId) return ("這是圖形裡的字：改那個圖形的 label。");
  draft.expect(id, version);
  const before = draft.get(id);
  draft.update(id, changes);
  // a frame's contents move with it, as on the canvas (they are clipped to it)
  if (before.kind === "frame") {
    const was = before.data as { x: number; y: number };
    const now = draft.get(id).data as { x: number; y: number };
    const dx = now.x - was.x, dy = now.y - was.y;
    if (dx !== 0 || dy !== 0) {
      for (const e of elements) {
        const d = draft.get(e.id).data as { x: number; y: number; frameId?: string | null; type?: string };
        if (d.frameId === id && d.type !== "arrow") draft.update(e.id, { x: d.x + dx, y: d.y + dy });
      }
    }
  }
  return undefined;
}

/**
 * Puts what was added without a position beside what the space holds (and what this batch placed itself): to its
 * right, one under another, so nothing lands on top of anything. Their arrows follow them.
 */
function placeBeside(draft: SpaceDraft, existing: ElementRecord[], added: string[], later: ReadonlySet<string>, units: ReadonlyMap<string, string[]>) {
  if (later.size === 0) return;
  let right = -Infinity, top = Infinity;
  const extend = (d: { x?: number; y?: number; width?: number; height?: number; type?: string; isDeleted?: boolean }) => {
    if (d.isDeleted || typeof d.x !== "number" || typeof d.y !== "number") return;
    right = Math.max(right, d.x + (d.width ?? 0));
    top = Math.min(top, d.y);
  };
  /** what an added thing is made of: one element, or everything placed from one library item */
  const partsOf = (id: string) => units.get(id) ?? [id];
  for (const e of existing) extend(e.data as object);
  for (const id of added) {
    if (later.has(id)) continue;
    for (const part of partsOf(id)) if ((draft.get(part).data as { type?: string }).type !== "arrow") extend(draft.get(part).data as object);
  }
  const x = right === -Infinity ? 0 : Math.round(right + GAP);
  let y = top === Infinity ? 0 : Math.round(top);
  for (const id of added) {
    if (!later.has(id)) continue;
    const parts = partsOf(id);
    const box = boxOf(parts.map((p) => draft.get(p).data as Box));
    draft.move(parts, x - box.x, y - box.y);
    y += Math.round(box.height) + STACK_GAP;
  }
}

export type Box = { x: number; y: number; width: number; height: number; points?: [number, number][] };
/** the box a few elements cover (a line's by its points) */
export function boxOf(boxes: Box[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes) {
    const xs = b.points?.length ? b.points.map((p) => b.x + p[0]) : [b.x, b.x + b.width];
    const ys = b.points?.length ? b.points.map((p) => b.y + p[1]) : [b.y, b.y + b.height];
    x0 = Math.min(x0, ...xs); x1 = Math.max(x1, ...xs); y0 = Math.min(y0, ...ys); y1 = Math.max(y1, ...ys);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

