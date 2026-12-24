import { STICKY_COLORS } from "../canvas/new-card";

/** a note drawn on a space's thumbnail, in % of the thumbnail */
export interface BoardNote { left: number; top: number; width: number; height: number; color: string }

/**
 * a space without a cover image shows a few sticky notes on a dotted board: only a picture of a whiteboard, not what
 * is on its canvas (the list does not read the canvas). They come from the id, so a space keeps its look
 */
export function boardNotes(id: string): BoardNote[] {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  let seed = Math.abs(h) || 1;
  const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const count = 3 + Math.floor(next() * 3);
  const notes: BoardNote[] = [];
  for (let i = 0; i < count; i++) {
    const width = 14 + Math.round(next() * 8);
    const height = Math.round(width * 1.25);
    notes.push({
      left: 8 + Math.round(next() * (84 - width)),
      top: 10 + Math.round(next() * (80 - height)),
      width, height,
      color: STICKY_COLORS[Math.floor(next() * STICKY_COLORS.length)]!,
    });
  }
  return notes;
}
