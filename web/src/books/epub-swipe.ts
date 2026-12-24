/**
 * How far a swipe has to carry the page, as a share of its width, for letting go to turn it. foliate-js on its own
 * turns only past half the page (or on a quick flick); a short, slow swipe is enough here.
 */
export const SWIPE_TURN = 0.15;

/** a fast swipe back against the move: the reader changed their mind, foliate-js decides as it would (px/ms) */
const BACK_FLICK = 0.2;

/**
 * The velocity to hand foliate-js's `snap` when a finger is let go: foliate-js lands on the page under the middle of
 * the screen once carried on by `velocity × page` (the other way in a right-to-left book). Past SWIPE_TURN of the
 * page from where the swipe began, it is carried on just far enough to land on the next page (or the one before).
 * `from` and `start` are where the page began and is now, as foliate-js counts (`start`: px into the chapter).
 */
export function swipeVelocity(at: { from: number; start: number; size: number; velocity: number; rtl: boolean }) {
  const { start, size, velocity, rtl } = at;
  const from = Math.round(at.from / size) * size;
  const moved = start - from;
  if (!(size > 0) || Math.abs(moved) < SWIPE_TURN * size) return velocity;
  const way = Math.sign(moved);
  const toward = (rtl ? -velocity : velocity) * size;
  if (way * toward < -BACK_FLICK * size) return velocity;
  // to the middle of the page next to the one it began on
  const needed = from + way * size + size / 2 - (start + size / 2);
  if (way * toward >= way * needed) return velocity;
  return (rtl ? -needed : needed) / size;
}

/** which way a chapter's pages go, as foliate-js's paginator reads it from the chapter's document */
export function pagesWay(doc: Document): { vertical: boolean; rtl: boolean } {
  const { writingMode, direction } = doc.defaultView!.getComputedStyle(doc.body);
  return {
    vertical: writingMode === "vertical-rl" || writingMode === "vertical-lr",
    rtl: doc.body.dir === "rtl" || direction === "rtl" || doc.documentElement.dir === "rtl",
  };
}
