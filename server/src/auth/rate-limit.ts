export interface LoginLimiter {
  isBlocked(key: string): boolean;
  recordFailure(key: string): void;
  reset(key: string): void;
  /** addresses currently remembered */
  size(): number;
}

/**
 * The window starts at the first failure and clears itself once it has passed. Addresses that never come back
 * are swept once per window, and at most maxEntries are kept (the oldest go first), so many distinct addresses
 * cannot grow memory without limit.
 */
export function createLoginLimiter(opts: {
  maxFailures: number; windowMs: number; now: () => number; maxEntries?: number;
}): LoginLimiter {
  const failures = new Map<string, { since: number; count: number }>();
  const maxEntries = opts.maxEntries ?? 10_000;
  let lastSweep = opts.now();

  const sweep = () => {
    const now = opts.now();
    if (now - lastSweep >= opts.windowMs) {
      lastSweep = now;
      for (const [key, entry] of failures) if (now - entry.since >= opts.windowMs) failures.delete(key);
    }
    // insertion order is first-failure order: the oldest windows are dropped first
    for (const key of failures.keys()) {
      if (failures.size < maxEntries) break;
      failures.delete(key);
    }
  };

  const current = (key: string) => {
    const entry = failures.get(key);
    if (entry && opts.now() - entry.since >= opts.windowMs) {
      failures.delete(key);
      return undefined;
    }
    return entry;
  };

  return {
    isBlocked: (key) => (current(key)?.count ?? 0) >= opts.maxFailures,
    recordFailure(key) {
      const entry = current(key);
      if (entry) {
        entry.count++;
        return;
      }
      sweep();
      failures.set(key, { since: opts.now(), count: 1 });
    },
    reset: (key) => { failures.delete(key); },
    size: () => failures.size,
  };
}
