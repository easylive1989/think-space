/** how a picture opened large is zoomed by a pinch: its scale, and how far it is moved from the middle (px) */
export interface PictureZoomState { scale: number; x: number; y: number }

export const FITTED: PictureZoomState = { scale: 1, x: 0, y: 0 };
/** a pinch makes a picture at most this many times as large as it fits the screen */
export const MAX_PINCH = 5;
/** a press that moves more than this (px) is a drag, not a click */
export const DRAG_SLOP = 4;

/**
 * The picture scaled by a factor around a point (relative to where the picture's middle is when fitted), so that what
 * is under the fingers stays there. Never smaller than fitted: back at the screen's size it is in the middle again.
 */
export function zoomAround(z: PictureZoomState, factor: number, px: number, py: number): PictureZoomState {
  const scale = Math.min(MAX_PINCH, Math.max(1, z.scale * factor));
  if (scale === 1) return FITTED;
  const k = scale / z.scale;
  return { scale, x: px - k * (px - z.x), y: py - k * (py - z.y) };
}

/** the picture moved by a finger, as far as it still covers the middle (half its width, height either way) */
export function panBy(z: PictureZoomState, dx: number, dy: number, width: number, height: number): PictureZoomState {
  if (z.scale === 1) return z;
  const room = (size: number) => (size * z.scale) / 2;
  const clamp = (v: number, size: number) => Math.min(room(size), Math.max(-room(size), v));
  return { scale: z.scale, x: clamp(z.x + dx, width), y: clamp(z.y + dy, height) };
}

/**
 * Where to scroll so that the point clicked (a fraction across and down the fitted picture) is under the pointer
 * again once the picture is at its own size.
 */
export function scrollToKeep(fx: number, fy: number, natural: { width: number; height: number },
  pointer: { x: number; y: number }, offset: { left: number; top: number }) {
  return { left: Math.max(0, offset.left + fx * natural.width - pointer.x), top: Math.max(0, offset.top + fy * natural.height - pointer.y) };
}
