import type { HighlightColor } from "@think/shared";

/**
 * Highlights drawn on a page with the CSS Custom Highlight API: one registered highlight a colour (styles.css's
 * ::highlight(think-hl-yellow) and the rest), and one for showing which it is (think-hl-focus). The page's own
 * elements are left as they are, so nothing a reader does (selecting, scrolling) is slowed or broken. A browser
 * without the API draws nothing; the side column lists them all the same.
 */
export interface Painter {
  /** draws `key` (a highlight, or a part of one) over these ranges, in its colour, instead of where it was */
  set(key: string, color: HighlightColor, ranges: readonly Range[]): void;
  remove(key: string): void;
  /** blinks a highlight a few times, to show which it is */
  flash(ranges: readonly Range[]): void;
  /** takes away everything this painter drew */
  clear(): void;
}

const layerName = (color: HighlightColor) => `think-hl-${color}`;
export const FOCUS_LAYER = "think-hl-focus";
/** on, off, on, off: how long each lasts */
const FLASH_MS = [450, 200, 450, 200, 900];

/** the page's registered highlights, where the browser has them */
function registry(): HighlightRegistry | null {
  return typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight === "function" ? CSS.highlights : null;
}

export function createPainter(): Painter {
  const highlights = registry();
  const drawn = new Map<string, { color: HighlightColor; ranges: readonly Range[] }>();
  let timers: ReturnType<typeof setTimeout>[] = [];
  let flashing: readonly Range[] = [];

  const layer = (name: string): Highlight | null => {
    if (!highlights) return null;
    let h = highlights.get(name);
    if (!h) {
      h = new Highlight();
      highlights.set(name, h);
    }
    return h;
  };
  const stopFlash = () => {
    for (const t of timers) clearTimeout(t);
    timers = [];
    const focus = layer(FOCUS_LAYER);
    for (const r of flashing) focus?.delete(r);
    flashing = [];
  };

  const painter: Painter = {
    set(key, color, ranges) {
      painter.remove(key);
      const h = layer(layerName(color));
      for (const r of ranges) h?.add(r);
      drawn.set(key, { color, ranges });
    },
    remove(key) {
      const was = drawn.get(key);
      if (!was) return;
      const h = layer(layerName(was.color));
      for (const r of was.ranges) h?.delete(r);
      drawn.delete(key);
    },
    flash(ranges) {
      stopFlash();
      const focus = layer(FOCUS_LAYER);
      if (!focus || ranges.length === 0) return;
      flashing = ranges;
      let at = 0;
      FLASH_MS.forEach((ms, i) => {
        timers.push(setTimeout(() => {
          for (const r of ranges) (i % 2 === 0 ? focus.add(r) : focus.delete(r));
        }, at));
        at += ms;
      });
      timers.push(setTimeout(stopFlash, at));
    },
    clear() {
      stopFlash();
      for (const key of [...drawn.keys()]) painter.remove(key);
    },
  };
  return painter;
}

/** the highlight under a point on the screen, of those drawn: the one made last where they overlap */
export function rangeAt(ranges: Iterable<[string, readonly Range[]]>, x: number, y: number): { id: string; rect: DOMRect } | undefined {
  let hit: { id: string; rect: DOMRect } | undefined;
  for (const [id, parts] of ranges) {
    for (const range of parts) {
      for (const rect of range.getClientRects()) {
        if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) hit = { id, rect };
      }
    }
  }
  return hit;
}
