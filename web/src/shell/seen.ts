import { useEffect } from "react";
import { taipeiDayOf } from "@think/shared";
import { api, ApiError } from "../api/client";
import { useAuth } from "../auth/auth";
import { createReadingMeter, type ReadingMeter, type Said } from "./reading-meter";

export type SeenKind = "article" | "book" | "space";

const TICK_MS = 1000;
/** an article's words as the reading area scrolls them: read, being written, or a page in its frame. A PDF has none */
const WORDS = ".article-read .article-body, .article-body-editing, .article-html";
const ACTIVITY = ["scroll", "wheel", "keydown", "pointerdown", "pointermove", "touchmove"] as const;

/** what the page reads now, by its id: what a reader, a player or a board's save says of anything else is let be */
const meters = new Map<string, { meter: ReadingMeter; scrolls: boolean }>();
/** boards whose page went, and when: their last changes are saved only then */
const left = new Map<string, number>();
const LEFT_MS = 15_000;

/** refused (signed out, deleted elsewhere) is not to be said again; only what did not get there is */
const say = (kind: SeenKind, id: string, said: Said, keepalive: boolean) =>
  api.recordView({ kind, id, ...said }, { keepalive }).catch((err) => {
    if (!(err instanceof ApiError) || err.status >= 500) throw err;
  });

/** a book or a PDF is read this far (0 to 1), turning its pages: something done, also inside an EPUB's own frame */
export function readTo(id: string, fraction: number): void {
  const meter = meters.get(id)?.meter;
  meter?.touch();
  meter?.reached(fraction);
}

/** an article's video or audio is at this second of so many */
export function playedTo(id: string, seconds: number, duration: number | undefined): void {
  const on = meters.get(id);
  const length = duration !== undefined && Number.isFinite(duration) && duration > 0 ? duration : undefined;
  on?.meter.played(on.scrolls ? undefined : length);
  if (on?.scrolls && length) on.meter.reached(seconds / length);
}

/** a change made on a board's page is being saved */
export function boardEdited(id: string): void {
  const meter = meters.get(id)?.meter;
  if (meter) return meter.edited();
  if (Date.now() - (left.get(id) ?? -Infinity) > LEFT_MS) return;
  left.delete(id);
  say("space", id, { seconds: 0, edited: true }, true).catch(() => {});
}

/**
 * how far down its words the reading area shows, or undefined when there are none to measure, or not yet: a page in its
 * frame has no height of its own until it is loaded, nor has a picture on the screen still coming
 */
export function shownOf(doc: Document): number | undefined {
  const words = doc.querySelector(WORDS);
  const page = words?.closest(".reader-main");
  if (!words || !page) return undefined;
  const box = words.getBoundingClientRect();
  if (box.height <= 0) return undefined;
  const bottom = page.getBoundingClientRect().bottom;
  const frame = words.querySelector<HTMLElement>(":scope > iframe");
  if (frame && !frame.style.height) return undefined;
  for (const img of words.querySelectorAll("img")) if (!img.complete && img.getBoundingClientRect().top < bottom) return undefined;
  return Math.min(1, Math.max(0, (bottom - box.top) / box.height));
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
      dayOf: taipeiDayOf,
      send: (said, keepalive) => say(kind, id, said, keepalive),
    });
    const on = { meter, scrolls };
    meters.set(id, on);
    left.delete(id);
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
      if (meters.get(id) === on) meters.delete(id);
      if (kind === "space") left.set(id, Date.now());
      away();
    };
  }, [owner, kind, id, scrolls]);
}
