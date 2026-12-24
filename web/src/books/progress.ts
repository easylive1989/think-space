import type { EbookProgress } from "@think/shared";

/** a reader waits this long after a move before saying where it is: turning pages is not a stream of writes */
const PROGRESS_DELAY_MS = 3000;

export interface ProgressSaver<T = EbookProgress> {
  /** where the reader is now */
  record(progress: T): void;
  /** sends what waits at once; keepalive as the page goes away (the request outlives it) */
  flush(keepalive?: boolean): void;
}

const same = <T>(a: T | null, b: T) => a !== null && JSON.stringify(a) === JSON.stringify(b);

/**
 * Where the reader is, sent to the server at most once every few seconds, the latest place only. There is no
 * version to check: progress is not content, and the last device to say where it was wins.
 */
export function createProgressSaver<T = EbookProgress>(send: (progress: T, keepalive: boolean) => Promise<void>, delayMs = PROGRESS_DELAY_MS): ProgressSaver<T> {
  let waiting: T | null = null;
  let sent: T | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = (keepalive = false) => {
    if (timer !== null) { clearTimeout(timer); timer = null; }
    const progress = waiting;
    waiting = null;
    if (progress === null || same(sent, progress)) return;
    sent = progress;
    // a failed send is sent again with the next move
    send(progress, keepalive).catch(() => { if (same(sent, progress)) sent = null; });
  };

  return {
    record(progress) {
      if (same(sent, progress) && timer === null) return;
      waiting = progress;
      timer ??= setTimeout(() => flush(false), delayMs);
    },
    flush,
  };
}
