import { useEffect } from "react";
import { api } from "../api/client";
import { useAuth } from "../auth/auth";
import { createReadingMeter, type ReadingMeter } from "./reading-meter";

export type SeenKind = "article" | "book" | "space";

const TICK_MS = 1000;
/** an article's words as the reading area scrolls them: read, being written, or a page in its frame. A PDF has none */
const WORDS = ".article-read .article-body, .article-body-editing, .article-html";
const ACTIVITY = ["scroll", "wheel", "keydown", "pointerdown", "pointermove", "touchmove"] as const;

/** what the page reads now, by its id: what a reader, a player or a board's save says of anything else is let be */
const meters = new Map<string, ReadingMeter>();

/** a book or a PDF is read this far (0 to 1), turning its pages: something done, also inside an EPUB's own frame */
export function readTo(id: string, fraction: number): void {
  const meter = meters.get(id);
  meter?.touch();
  meter?.reached(fraction);
}

/** an article's video or audio is at this second of so many */
export function playedTo(id: string, seconds: number, duration: number | undefined): void {
  meters.get(id)?.played(duration !== undefined && duration > 0 ? seconds / duration : undefined);
}

/** a change made on a board's page was saved */
export function boardEdited(id: string): void {
  meters.get(id)?.edited();
}

/** how far down its words the reading area shows, or undefined when there are none to measure */
export function shownOf(doc: Document): number | undefined {
  const words = doc.querySelector(WORDS);
  const page = words?.closest(".reader-main");
  if (!words || !page) return undefined;
  const box = words.getBoundingClientRect();
  if (box.height <= 0) return undefined;
  return Math.min(1, Math.max(0, (page.getBoundingClientRect().bottom - box.top) / box.height));
}

/**
 * 和 AI 一起回顧: tells the server the owner opened this, for how long it is read and how far in, so what was only
 * glanced at is not among what that day had. Not a visitor, not a board embedded in an article (ViewOnly), not the panel
 * beside, not the trial; undefined while it is not shown yet. `scrolls`: reading it is scrolling down it (not for a
 * video or an audio without its transcript, which is watched). Measured once a second, never as it scrolls, and
 * nothing is drawn again for it
 */
export function useSeen(kind: SeenKind, id: string | undefined, scrolls = kind === "article"): void {
  const { owner } = useAuth();
  useEffect(() => {
    if (!owner || !id || __TRIAL__) return;
    const meter = createReadingMeter({
      now: Date.now,
      visible: () => document.visibilityState === "visible",
      send: (said, keepalive) => api.recordView({ kind, id, ...said }, { keepalive }),
    });
    meters.set(id, meter);
    const tick = () => {
      const shown = scrolls && document.visibilityState === "visible" ? shownOf(document) : undefined;
      if (shown !== undefined) meter.reached(shown);
      meter.tick();
    };
    const timer = window.setInterval(tick, TICK_MS);
    const touch = () => meter.touch();
    const away = () => meter.flush(true);
    const hidden = () => { if (document.visibilityState === "hidden") away(); else meter.touch(); };
    for (const type of ACTIVITY) document.addEventListener(type, touch, { capture: true, passive: true });
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", away);
    return () => {
      window.clearInterval(timer);
      for (const type of ACTIVITY) document.removeEventListener(type, touch, { capture: true });
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", away);
      if (meters.get(id) === meter) meters.delete(id);
      away();
    };
  }, [owner, kind, id, scrolls]);
}
