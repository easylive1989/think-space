import { DraftError } from "./draft-error";
import { newElementId } from "./elements";
import type { ElementInput } from "./model";

/*
 * The owner's Excalidraw library (素材庫) used without a canvas (think CLI, the Claude connector): what each item is,
 * and an item's elements copied onto a space the way Excalidraw itself copies them when one is dragged out
 * (docs/superpowers/specs/2026-11-19-library-items-cli-mcp-design.md).
 */

type El = Record<string, any>;

/** one item of the library, as Excalidraw keeps it */
export interface LibraryItem {
  id: string;
  name?: string;
  status?: string;
  created?: number;
  elements: El[];
}

const isObject = (v: unknown): v is El => typeof v === "object" && v !== null && !Array.isArray(v);

/** the items of a library that read as items (the server only checks this much of what Excalidraw hands over) */
export const libraryItemsOf = (items: unknown[]): LibraryItem[] =>
  items.filter((i): i is LibraryItem => isObject(i) && typeof i.id === "string" && Array.isArray(i.elements) && i.elements.every(isObject));

const live = (item: LibraryItem) => item.elements.filter((e) => e.isDeleted !== true);

/** an image needs its file, which a library never carries; a card or an embed is this site's, placed on the website */
function whyNot(elements: El[]): string | undefined {
  if (elements.length === 0) return "這個素材是空的";
  if (elements.some((e) => e.type === "image")) return "這個素材裡有圖片（素材庫不帶圖檔），只能在網站上放";
  if (elements.some((e) => e.type === "embeddable" || e.type === "iframe")) return "這個素材裡有卡片或嵌入，只能在網站上放";
  if (elements.some((e) => e.type === "magicframe")) return "這個素材裡有 AI 框，只能在網站上放";
  if (elements.some((e) => JSON.stringify(e).length > 1_000_000)) return "這個素材裡有太大的元素";
  return undefined;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** the box an element covers (lines and arrows by their points; rotation left out) */
function boxOf(e: El) {
  const x = num(e.x), y = num(e.y);
  if (Array.isArray(e.points) && e.points.length > 0) {
    const xs = e.points.map((p: unknown[]) => num(p[0])), ys = e.points.map((p: unknown[]) => num(p[1]));
    return { x0: x + Math.min(...xs), y0: y + Math.min(...ys), x1: x + Math.max(...xs), y1: y + Math.max(...ys) };
  }
  return { x0: x, y0: y, x1: x + num(e.width), y1: y + num(e.height) };
}

function boundsOf(elements: El[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const e of elements) {
    const b = boxOf(e);
    x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
  }
  return x0 === Infinity ? { x: 0, y: 0, width: 0, height: 0 } : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

const round = (n: number) => Math.round(n * 10) / 10;
const MAX_TEXTS = 5;
const TEXT_LENGTH = 40;

/** what an item is, for picking one: its size, what shapes it has, the words in it, and whether it can be placed */
export function describeLibraryItem(item: LibraryItem) {
  const elements = live(item);
  const b = boundsOf(elements);
  const shapes: Record<string, number> = {};
  for (const e of elements) shapes[String(e.type)] = (shapes[String(e.type)] ?? 0) + 1;
  const texts = elements.filter((e) => e.type === "text" && typeof e.text === "string" && e.text.trim() !== "")
    .map((e) => { const t = (e.text as string).trim().replace(/\s+/g, " "); return t.length > TEXT_LENGTH ? `${t.slice(0, TEXT_LENGTH)}…` : t; })
    .slice(0, MAX_TEXTS);
  const reason = whyNot(elements);
  return {
    id: item.id, name: typeof item.name === "string" && item.name.trim() !== "" ? item.name : null,
    width: round(b.width), height: round(b.height), elements: elements.length, shapes, texts,
    placeable: reason === undefined, ...(reason !== undefined ? { reason } : {}),
  };
}

/** whether an item's name or words have this in them, any case */
export const libraryItemMatches = (item: LibraryItem, query: string) => {
  const q = query.trim().toLowerCase();
  if (q === "") return true;
  return [item.name, ...live(item).filter((e) => e.type === "text").map((e) => e.text)]
    .some((t) => typeof t === "string" && t.toLowerCase().includes(q));
};

/** an item by its id, or else by its whole name when only one has it */
export function findLibraryItem(items: LibraryItem[], ref: string): { item: LibraryItem; error?: undefined } | { item?: undefined; error: string } {
  const byId = items.find((i) => i.id === ref);
  if (byId) return { item: byId };
  const named = items.filter((i) => typeof i.name === "string" && i.name.trim() === ref.trim());
  if (named.length === 1) return { item: named[0]! };
  if (named.length > 1) return { error: `有 ${named.length} 個素材都叫「${ref}」，請改用 id：${named.map((i) => i.id).join("、")}` };
  return { error: `找不到素材「${ref}」（先列出素材庫看 id）` };
}

/** what an arrow can be bound to, as on the canvas (a label inside a shape goes with its shape) */
const BINDABLE = new Set(["rectangle", "diamond", "ellipse", "text"]);

const randomInt = () => crypto.getRandomValues(new Uint32Array(1))[0]! >>> 1;

/**
 * An item's elements as a space stores them, ready to add: every id new (and the groups, bindings, labels and frames
 * between them pointing at the new ids; anything pointing outside the item let go), one more group around the whole
 * item so it is picked and moved as one, its top-left at (x, y), and the elements outside a frame of their own put
 * in `frame`. `anchor`: the largest element an arrow can bind to, or null. No indices: the draft gives those.
 */
export function libraryElements(item: LibraryItem, o: { x: number; y: number; frame?: string | null }): { elements: ElementInput[]; anchor: string | null } {
  const elements = live(item);
  const reason = whyNot(elements);
  if (reason !== undefined) throw new DraftError(reason);
  if (o.frame && elements.some((e) => e.type === "frame" || e.type === "magicframe")) throw new DraftError("這個素材裡有框，框不能放進另一個框");
  const ids = new Map(elements.map((e) => [e.id as string, newElementId()]));
  const groups = new Map<string, string>();
  const groupOf = (g: string) => { if (!groups.has(g)) groups.set(g, newElementId()); return groups.get(g)!; };
  // as on the canvas, a frame and what is in it are never one group
  const whole = elements.length > 1 && !elements.some((e) => e.type === "frame" || e.type === "magicframe") ? [newElementId()] : [];
  const mapId = (v: unknown) => (typeof v === "string" ? ids.get(v) ?? null : null);
  const binding = (b: unknown) => {
    if (!isObject(b)) return null;
    const to = mapId(b.elementId);
    return to ? { ...b, elementId: to } : null;
  };
  const b = boundsOf(elements);
  const dx = o.x - b.x, dy = o.y - b.y;
  const now = Date.now();
  let anchor: { id: string; area: number } | null = null;
  const out = elements.map((e): ElementInput => {
    const id = ids.get(e.id)!;
    const data: El = {
      ...e, id, x: num(e.x) + dx, y: num(e.y) + dy,
      groupIds: [...(Array.isArray(e.groupIds) ? e.groupIds.filter((g: unknown): g is string => typeof g === "string").map(groupOf) : []), ...whole],
      frameId: mapId(e.frameId) ?? (e.type === "frame" ? null : o.frame ?? null),
      boundElements: Array.isArray(e.boundElements)
        ? e.boundElements.filter(isObject).flatMap((x) => { const to = mapId(x.id); return to ? [{ ...x, id: to }] : []; })
        : e.boundElements ?? null,
      seed: randomInt(), version: 1, versionNonce: randomInt(), updated: now, isDeleted: false,
    };
    delete data.index;
    if ("containerId" in e) data.containerId = mapId(e.containerId);
    if ("startBinding" in e) data.startBinding = binding(e.startBinding);
    if ("endBinding" in e) data.endBinding = binding(e.endBinding);
    if (Array.isArray(data.boundElements) && data.boundElements.length === 0) data.boundElements = null;
    if (BINDABLE.has(e.type) && !(e.type === "text" && data.containerId)) {
      const area = num(e.width) * num(e.height);
      if (!anchor || area > anchor.area) anchor = { id, area };
    }
    if (e.type === "frame") return { id, kind: "frame", text: typeof e.name === "string" ? e.name : "", data };
    return { id, kind: "shape", text: e.type === "text" && typeof e.text === "string" ? e.text : "", data };
  });
  return { elements: out, anchor: (anchor as { id: string } | null)?.id ?? null };
}
