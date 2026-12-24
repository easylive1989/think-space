import { createProgressSaver } from "../books/progress";

/** while it plays, where it is is sent at most this often */
export const PLAYED_SAVE_MS = 5000;
/** this close to the end (or the last 5% of a short one) it counts as heard, and the next time starts over */
const HEARD_LEFT_S = 30;
/** before this, there is nothing to go on from */
const BEGUN_S = 3;

/** where to start next time, in seconds (0: from the start), from where it stopped and how long it is (if known) */
export function playedToKeep(seconds: number, duration: number | undefined): number {
  if (!Number.isFinite(seconds) || seconds < BEGUN_S) return 0;
  if (duration !== undefined && Number.isFinite(duration) && duration > 0 && seconds >= duration - Math.min(HEARD_LEFT_S, duration * 0.05)) return 0;
  return Math.round(seconds * 10) / 10;
}

/** 0:05, 12:34, 1:02:05: as the transcript writes its times */
export function clockOf(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

export interface PlayedSaver {
  /** where the video or audio is now, and how long it is when known */
  record(seconds: number, duration?: number): void;
  /** sends what waits at once; keepalive as the page goes away */
  flush(keepalive?: boolean): void;
}

/**
 * Where an article's video or audio was stopped, sent to the server every few seconds as it plays (the latest place
 * only), so any device goes on from there. No version: the last device to say wins, as for a book's progress.
 */
export function createPlayedSaver(send: (seconds: number, keepalive: boolean) => Promise<void>, delayMs = PLAYED_SAVE_MS): PlayedSaver {
  const saver = createProgressSaver<number>(send, delayMs);
  return {
    record: (seconds, duration) => saver.record(playedToKeep(seconds, duration)),
    flush: (keepalive) => saver.flush(keepalive),
  };
}
