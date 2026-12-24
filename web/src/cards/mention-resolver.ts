import { useMemo, useSyncExternalStore } from "react";
import type { ElementSummary } from "@think/shared";
import { api } from "../api/client";

export interface MentionResolver {
  /** cached summary, or undefined while unknown; asks the server (batched) for unknown or stale ids */
  get(id: string): ElementSummary | undefined;
  /** marks every answer stale (still shown) so the next read refetches, e.g. after a save renamed a target */
  invalidate(): void;
  subscribe(fn: () => void): () => void;
}

export function createMentionResolver(opts: {
  lookup: (ids: string[]) => Promise<ElementSummary[]>;
  setTimer: (fn: () => void, ms: number) => unknown;
  batchMs?: number;
  maxBatch?: number;
}): MentionResolver {
  const batchMs = opts.batchMs ?? 50;
  const maxBatch = opts.maxBatch ?? 200;
  const cache = new Map<string, ElementSummary>();
  const stale = new Set<string>();
  const queued = new Set<string>();
  const inFlight = new Set<string>();
  const listeners = new Set<() => void>();
  let scheduled = false;

  const notify = () => { for (const l of listeners) l(); };

  function send() {
    scheduled = false;
    const ids = [...queued];
    queued.clear();
    for (let i = 0; i < ids.length; i += maxBatch) {
      const chunk = ids.slice(i, i + maxBatch);
      for (const id of chunk) inFlight.add(id);
      opts.lookup(chunk).then((summaries) => {
        for (const s of summaries) { cache.set(s.id, s); stale.delete(s.id); }
        notify();
      }, () => { /* unknown ids stay unknown and are asked for again on the next read */ })
        .finally(() => { for (const id of chunk) inFlight.delete(id); });
    }
  }

  return {
    get(id) {
      const known = cache.get(id);
      if ((!known || stale.has(id)) && !queued.has(id) && !inFlight.has(id)) {
        queued.add(id);
        if (!scheduled) { scheduled = true; opts.setTimer(send, batchMs); }
      }
      return known;
    },
    invalidate() {
      for (const id of cache.keys()) stale.add(id);
      notify();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}

export const mentionResolver = createMentionResolver({
  lookup: (ids) => api.lookup(ids),
  setTimer: (fn, ms) => window.setTimeout(fn, ms),
});

/** re-renders only when the summaries of these ids change */
export function useMentionSummaries(ids: string[], resolver: MentionResolver = mentionResolver): Map<string, ElementSummary> {
  const key = useSyncExternalStore(resolver.subscribe, () =>
    ids.map((id) => { const s = resolver.get(id); return s ? JSON.stringify(s) : "?"; }).join("\n"));
  return useMemo(() => {
    const map = new Map<string, ElementSummary>();
    for (const id of ids) { const s = resolver.get(id); if (s) map.set(id, s); }
    return map;
  }, [key]);
}
