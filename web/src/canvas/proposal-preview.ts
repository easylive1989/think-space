import { boardChanges, type BoardChange, type BoardProposalContent, type ElementInput } from "@think/shared";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { fromRecord, sortForScene } from "./element-mapping";

/**
 * A free board's proposal drawn (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 5): the board as
 * proposed, what it deletes still there (faded), and where each change's mark goes. It is drawn in a canvas of its
 * own, over the board: the board's scene, and so what is saved, never holds any of it.
 */

/** a change's mark: a frame round the element, in the change's colour, with its sign at the corner */
export interface PreviewMark extends Pick<BoardChange, "id" | "change"> {
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
}

export interface ProposalPreview {
  /** in the order Excalidraw draws them */
  elements: ExcalidrawElement[];
  /** in the order of the proposal's changes; a change without one is drawn inside another's (a shape's words) */
  marks: PreviewMark[];
  /** every change of the proposal: how its element is changed; a removed one with how see-through it is on the board */
  changes: (Pick<BoardChange, "id" | "change"> & { opacity?: number })[];
}

/** how far a mark's frame stands off its element */
export const MARK_PAD = 8;
/** how see-through what the proposal deletes is drawn (Excalidraw's 0–100) */
const REMOVED_OPACITY = 35;

const asElement = (e: ElementInput): ExcalidrawElement => fromRecord({ ...e, spaceId: "", version: 0, updatedAt: 0 });

/** an element's box (a line's from its points: its x and y are its first point's, not its corner's) */
function boxOf(el: ExcalidrawElement): Pick<PreviewMark, "x" | "y" | "width" | "height" | "angle"> {
  const points = (el as { points?: readonly (readonly [number, number])[] }).points;
  if (Array.isArray(points) && points.length) {
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    return { x: el.x + left, y: el.y + top, width: Math.max(...xs) - left, height: Math.max(...ys) - top, angle: 0 };
  }
  return { x: el.x, y: el.y, width: el.width, height: el.height, angle: el.angle ?? 0 };
}

export function proposalPreview(live: readonly ExcalidrawElement[], p: BoardProposalContent): ProposalPreview {
  const out = new Map(live.filter((el) => !el.isDeleted).map((el) => [el.id, el]));
  const changes = boardChanges(p);
  const how = new Map(changes.map((c) => [c.id, c.change]));
  const opacity = new Map<string, number>();
  for (const [id, after] of Object.entries(p.after)) {
    if (after) { out.set(id, asElement(after)); continue; }
    const was = out.get(id) ?? (p.before[id] ? asElement(p.before[id]!) : undefined);
    if (!was) continue;
    opacity.set(id, was.opacity ?? 100);
    out.set(id, { ...was, isDeleted: false, opacity: REMOVED_OPACITY } as ExcalidrawElement);
  }
  const marks: PreviewMark[] = [];
  for (const c of changes) {
    const el = out.get(c.id);
    if (!el) continue;
    // a shape's words change with it: one mark, the shape's
    const inside = (el as { containerId?: string | null }).containerId;
    if (inside && how.get(inside) === c.change) continue;
    const box = boxOf(el);
    marks.push({
      id: c.id, change: c.change, x: box.x - MARK_PAD, y: box.y - MARK_PAD, width: box.width + 2 * MARK_PAD, height: box.height + 2 * MARK_PAD, angle: box.angle,
    });
  }
  return { elements: sortForScene([...out.values()]), marks, changes: changes.map(({ id, change }) => ({ id, change, ...(opacity.has(id) ? { opacity: opacity.get(id)! } : {}) })) };
}

/** the mark a point of the board is in: the smallest, when they nest; undefined when it is in none */
export function markAt(marks: readonly PreviewMark[], x: number, y: number): PreviewMark | undefined {
  return marks
    .filter((m) => x >= m.x && x <= m.x + m.width && y >= m.y && y <= m.y + m.height)
    .sort((a, b) => a.width * a.height - b.width * b.height)[0];
}
