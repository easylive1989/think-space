/**
 * How long one page is really read, and how far in (2026-12-25, docs/superpowers/specs/2026-12-25-review-only-read-design.md):
 * time counts only while the page is in front of the owner and they did something in the last two minutes, or while its
 * video or audio plays. Said to the server a moment after it opens, then every half minute while there is more to say,
 * and as the page goes away. What counts as having read it is the server's (domain/reading.ts).
 */

/** shown this long before anything is said: passing through on the way elsewhere is not opening it */
const FIRST_MS = 1500;
const EVERY_MS = 30_000;
/** nothing done for this long: they went away from it */
const IDLE_MS = 120_000;
/** a video or an audio says where it is at least this often while it plays */
const PLAYING_MS = 3000;
/** the longest one tick may count: the computer slept, or the browser held the timer back */
const STEP_MS = 5000;
/** the most the server takes at once */
const SAY_MAX_S = 120;

export interface Said { seconds: number; reach?: number; from?: number; length?: number; edited?: true }

export interface ReadingMeter {
  /** the owner did something: scrolled, typed, pointed */
  touch(): void;
  /** this far in (0 to 1) */
  reached(fraction: number): void;
  /** its video or audio is playing; how long it is, when that is what counts (nothing to read) */
  played(length?: number): void;
  /** a board was changed on its page */
  edited(): void;
  /** counts the time since the last tick; called about once a second */
  tick(): void;
  /** says what waits at once; keepalive as the page goes away (the request outlives it) */
  flush(keepalive?: boolean): void;
}

export function createReadingMeter(o: {
  now(): number;
  visible(): boolean;
  /** the day a moment is on: how far in is each day's own */
  dayOf(at: number): string;
  send(said: Said, keepalive: boolean): Promise<void>;
}): ReadingMeter {
  const opened = o.now();
  let last = opened;
  let touched = opened;
  let playedAt = -Infinity;
  let inFront = 0;
  let waiting = 0;
  let day = o.dayOf(opened);
  /** where it is now, the furthest it was that day, and where it was first */
  let at: number | undefined;
  let reach: number | undefined;
  let from: number | undefined;
  let length: number | undefined;
  let reachSaid: number | undefined;
  let changed = false;
  let said = false;
  /** when it was last tried, and what there was in all then */
  let triedAt: number | undefined;
  let triedWith = 0;
  let sending = false;

  const say = (keepalive: boolean) => {
    if (inFront < FIRST_MS || (sending && !keepalive)) return;
    if (said && waiting === 0 && reach === reachSaid && !changed) return;
    const seconds = Math.min(SAY_MAX_S, waiting / 1000);
    const was = { reachSaid, changed, said };
    waiting -= seconds * 1000;
    reachSaid = reach;
    changed = false;
    said = true;
    triedAt = o.now();
    triedWith = inFront;
    sending = true;
    o.send({ seconds: Math.round(seconds * 10) / 10, ...(reach !== undefined ? { reach, from } : {}), ...(length !== undefined ? { length } : {}), ...(was.changed ? { edited: true as const } : {}) }, keepalive)
      .catch(() => {
        // said again with what comes next
        waiting += seconds * 1000;
        reachSaid = was.reachSaid;
        changed ||= was.changed;
        said = was.said;
      })
      .finally(() => { sending = false; });
  };

  const tick = () => {
    const now = o.now();
    const step = Math.min(STEP_MS, Math.max(0, now - last));
    last = now;
    if (now - playedAt <= PLAYING_MS || (o.visible() && now - touched <= IDLE_MS)) {
      inFront += step;
      waiting += step;
    }
    if (triedAt === undefined) say(false);
    // (one that could not be said waits for more to say: a tab left open offline does not go on trying)
    else if (now - triedAt >= EVERY_MS && inFront > triedWith) say(false);
    if (o.dayOf(now) !== day) {
      day = o.dayOf(now);
      reach = from = at;
    }
  };

  const reached = (fraction: number) => {
    if (!Number.isFinite(fraction)) return;
    at = Math.round(Math.min(1, Math.max(0, fraction)) * 1e4) / 1e4;
    from ??= at;
    reach = Math.max(reach ?? 0, at);
  };

  return {
    touch() { touched = o.now(); },
    reached,
    played(ofLength) {
      playedAt = o.now();
      length = ofLength ?? length;
      tick();
    },
    edited() { changed = true; },
    tick,
    flush(keepalive = false) { tick(); say(keepalive); },
  };
}
