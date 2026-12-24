export interface RevisionWatch {
  /** this tab sent a save; a poll may see its revision before the save's answer arrives */
  ownSaveStarted(): void;
  /** a save made by this tab returned `revision`; anything but the next number means someone else wrote meanwhile */
  noteOwnSave(revision: number): void;
  /** a save made by this tab moved the revision on by one, and its answer did not say to what (the space's own fields) */
  noteOwnBump(): void;
  /** a save this tab sent wrote nothing (network error, refused) */
  ownSaveFailed(): void;
  /**
   * another writer's changes up to `revision` are shown here now (remote-elements.ts: AI 生成's writes): a poll that
   * sees it is not someone else's change
   */
  adoptRevision(revision: number): void;
  dispose(): void;
}

/**
 * Tells the page when someone else (the think CLI, another tab) changed this space: polls the space's revision
 * and compares it with what this tab has seen. Flags once; reloading is what clears it. A write in another space
 * that rewrote this one's shared cards moves the card revision instead: the page is asked to bring those cards up to
 * date (onCardsChanged, true once it has), and nothing is flagged.
 */
export function createRevisionWatch(opts: {
  initialRevision: number;
  initialCardRevision?: number;
  fetchRevision: () => Promise<number | { revision: number; cardRevision?: number }>;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  isHidden: () => boolean;
  onStale: () => void;
  onCardsChanged?: () => Promise<boolean>;
  /**
   * the revision moved on past what this tab knows: true when the page could show what did it (AI 生成's writes, which
   * it adopts), so nothing is flagged; "later" when it could not look this time (offline): it is asked again next time
   */
  explain?: (revision: number) => Promise<boolean | "later">;
  intervalMs?: number;
}): RevisionWatch {
  const intervalMs = opts.intervalMs ?? 10_000;
  let known = opts.initialRevision;
  let knownCards = opts.initialCardRevision;
  /** this tab's saves sent but not answered yet: each may already have moved the revision on */
  let inFlight = 0;
  let flagged = false;
  let disposed = false;
  let timer: unknown = null;

  const flag = () => {
    if (flagged || disposed) return;
    flagged = true;
    if (timer !== null) opts.clearTimer(timer);
    timer = null;
    opts.onStale();
  };

  /** flags, unless the page can show what moved the revision on */
  let explaining = false;
  const suspect = async (revision: number) => {
    if (!opts.explain) return flag();
    // one is being looked into: the next poll sees whatever it does not explain
    if (explaining) return;
    explaining = true;
    try {
      const shown = await opts.explain(revision).catch(() => false);
      if (shown === "later") return;
      if (shown) { known = Math.max(known, revision); return; }
    } finally {
      explaining = false;
    }
    flag();
  };

  const schedule = () => {
    if (disposed || flagged) return;
    timer = opts.setTimer(() => void poll(), intervalMs);
  };

  async function poll() {
    timer = null;
    // a tab in the background asks nothing; it checks again when its turn comes
    if (!opts.isHidden()) {
      try {
        const answer = await opts.fetchRevision();
        const { revision, cardRevision } = typeof answer === "number" ? { revision: answer, cardRevision: undefined } : answer;
        if (revision > known + inFlight) await suspect(revision);
        if (flagged) return;
        if (cardRevision !== undefined && cardRevision !== knownCards && opts.onCardsChanged && !disposed) {
          if (await opts.onCardsChanged()) knownCards = cardRevision;
        }
      } catch {
        // offline for a moment: try again next time
      }
    }
    schedule();
  }

  schedule();
  return {
    ownSaveStarted() { inFlight++; },
    noteOwnSave(revision) {
      inFlight = Math.max(0, inFlight - 1);
      if (revision > known + 1) return void suspect(revision);
      known = Math.max(known, revision);
    },
    noteOwnBump() {
      inFlight = Math.max(0, inFlight - 1);
      known++;
    },
    ownSaveFailed() { inFlight = Math.max(0, inFlight - 1); },
    adoptRevision(revision) { known = Math.max(known, revision); },
    dispose() {
      disposed = true;
      if (timer !== null) opts.clearTimer(timer);
    },
  };
}
