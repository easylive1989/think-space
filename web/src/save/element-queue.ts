import type { ElementInput, SaveBatch, SaveResult } from "@think/shared";
import { ApiError } from "../api/client";
import { t } from "../i18n";

/**
 * A board's elements as this tab has them, saved to the server in the background: what changed since the server last
 * took it, in batches, with retries, conflicts and refusals. Knows nothing of how a board draws its elements: the
 * adapter says what each one is.
 */
export interface QueueAdapter<T> {
  id(el: T): string;
  /** this tab's version of it: a new number for every change */
  version(el: T): number;
  deleted(el: T): boolean;
  /** false while it cannot be saved yet (an image still uploading); it waits */
  ready(el: T): boolean;
  toInput(el: T): ElementInput;
  /** how a message names it, such as 卡片「標題」; absent: 有 1 個元素 */
  name(el: T): string | undefined;
}

export type SaveQueueState =
  /** `warning` names elements the server refused, which stay unsaved until they change */
  | { status: "saved"; lastSavedAt: number | null; warning?: string }
  | { status: "pending" | "saving"; dirty: number }
  | { status: "error"; dirty: number; message: string; retryInMs: number }
  /** retrying cannot help (session expired, space deleted: `gone`) */
  | { status: "blocked"; dirty: number; message: string; gone?: boolean };

export interface ElementQueue<T> {
  /** call on every change; cheap, only schedules work */
  observe(elements: readonly T[]): void;
  /** send now, e.g. on pagehide; resolves when this attempt settles */
  flushNow(opts?: { keepalive?: boolean }): Promise<void>;
  /**
   * elements the server already holds as they are here (a card another space put here, another space's newer copy,
   * one it deleted): they count as saved, and later edits to them are based on these server versions
   */
  adopt(elements: readonly { el: T; serverVersion: number }[]): void;
  /** this element has changes here the server does not have yet, or that it refused */
  isUnsaved(id: string): boolean;
  /** changes here the server refused, or kept out as a conflict: waiting for the server will not save them */
  isStuck(id: string): boolean;
  /** the server's version this tab's copy of the element is based on */
  knownVersion(id: string): number | undefined;
  hasUnsaved(): boolean;
  /** elements whose changes here were not saved because they were changed elsewhere; reloading discards them */
  lostChanges(): number;
  state(): SaveQueueState;
  subscribe(fn: (s: SaveQueueState) => void): () => void;
  dispose(): void;
}

/** browsers refuse keepalive bodies over 64KB */
const KEEPALIVE_MAX_BYTES = 60_000;
/** the server accepts 10MB; leave room */
const REQUEST_MAX_BYTES = 5_000_000;
const backoffMs = (failures: number) => Math.min(1000 * 2 ** (failures - 1), 30_000);
const utf8 = new TextEncoder();
const bytesOf = (v: unknown) => utf8.encode(JSON.stringify(v)).length;
/** each element also costs its entry in the batch's base map: "id":123456, */
const baseBytes = (id: string) => id.length + 12;

type Item<T> =
  | { kind: "upsert"; id: string; version: number; input: ElementInput; bytes: number; el: T }
  | { kind: "delete"; id: string; bytes: number };

export interface QueueOptions<T> {
  adapter: QueueAdapter<T>;
  /** elements as loaded from the server; their versions count as already saved */
  initial: readonly T[];
  /** id -> the server's version of each loaded element; every save says which version it was based on */
  serverVersions?: Record<string, number>;
  /** elements the server kept its own newer copy of; this tab will not save them again */
  onConflict?: (ids: string[]) => void;
  /** every successful save's answer (its revision tells the page whether someone else wrote in between) */
  onSaved?: (result: SaveResult) => void;
  /** a request is about to go out / went out and wrote nothing (each start ends in onSaved or onSaveFailed) */
  onSaveStart?: () => void;
  onSaveFailed?: () => void;
  save: (batch: SaveBatch, opts: { keepalive: boolean }) => Promise<SaveResult>;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  debounceMs?: number;
  maxBatch?: number;
}

export function createElementQueue<T>(opts: QueueOptions<T>): ElementQueue<T> {
  const a = opts.adapter;
  const rejectedMessage = (el: T, why: string) => t("save.rejected", { name: a.name(el) ?? t("save.oneElement"), why });
  const debounceMs = opts.debounceMs ?? 800;
  const maxBatch = opts.maxBatch ?? 500;
  /** id -> Excalidraw version the server has; deleted elements are absent */
  const saved = new Map<string, number>();
  for (const el of opts.initial) if (!a.deleted(el)) saved.set(a.id(el), a.version(el));
  /** id -> the version the server refused; a newer version is tried again */
  const refused = new Map<string, { version: number; message: string }>();
  /** id -> the server's version this tab's copy is based on */
  const serverVersion = new Map(Object.entries(opts.serverVersions ?? {}));
  /** changed elsewhere after this tab loaded them: saving would overwrite that, so they wait for a reload */
  const conflicted = new Set<string>();
  let latest: readonly T[] = opts.initial;
  let timer: unknown = null;
  let inFlight: Promise<void> | null = null;
  let failures = 0;
  /** after a 400/413 on a batch, send one element per request to find the culprit */
  let isolating = false;
  let disposed = false;
  let current: SaveQueueState = { status: "saved", lastSavedAt: null };
  const listeners = new Set<(s: SaveQueueState) => void>();

  const setState = (next: SaveQueueState) => {
    if (JSON.stringify(next) === JSON.stringify(current)) return;
    current = next;
    for (const fn of listeners) fn(current);
  };

  // a function, so TypeScript does not keep a narrowing of `current` across awaits
  const isBlocked = () => current.status === "blocked";

  const warning = () => {
    if (conflicted.size > 0) return t("save.changedElsewhere", { n: conflicted.size });
    const messages = [...refused.values()].map((r) => r.message);
    if (messages.length === 0) return undefined;
    return messages.length === 1 ? messages[0] : t("save.cannotSaveN", { n: messages.length });
  };
  const savedState = (): SaveQueueState => {
    const w = warning();
    return w ? { status: "saved", lastSavedAt: opts.now(), warning: w } : { status: "saved", lastSavedAt: opts.now() };
  };

  function changes(): Item<T>[] {
    const items: Item<T>[] = [];
    for (const el of latest) {
      const id = a.id(el);
      const version = a.version(el);
      const deleted = a.deleted(el);
      if (conflicted.has(id)) continue;
      if (refused.get(id)?.version === version) continue;
      if (!deleted && !a.ready(el)) continue;
      if (deleted) {
        if (saved.has(id)) items.push({ kind: "delete", id, bytes: id.length + 3 + baseBytes(id) });
      } else if (saved.get(id) !== version) {
        const input = a.toInput(el);
        items.push({ kind: "upsert", id, version, input, bytes: bytesOf(input) + baseBytes(id), el });
      }
    }
    return items;
  }
  const dirtyCount = () => changes().length;

  /** groups items into requests by count and by body size */
  function chunk(items: Item<T>[], maxBytes: number): Item<T>[][] {
    const chunks: Item<T>[][] = [];
    let cur: Item<T>[] = [];
    let size = 0;
    for (const item of items) {
      const limit = isolating ? 1 : maxBatch;
      if (cur.length && (cur.length >= limit || size + item.bytes > maxBytes)) {
        chunks.push(cur);
        cur = [];
        size = 0;
      }
      cur.push(item);
      size += item.bytes;
    }
    if (cur.length) chunks.push(cur);
    return chunks;
  }

  function schedule(ms: number) {
    if (disposed) return;
    if (timer !== null) opts.clearTimer(timer);
    timer = opts.setTimer(() => { timer = null; void attempt(false); }, ms);
  }

  function attempt(forKeepalive: boolean): Promise<void> {
    if (inFlight) return inFlight;
    if (isBlocked()) return Promise.resolve();
    const items = changes();
    if (items.length === 0) {
      if (current.status !== "saved") setState(savedState());
      return Promise.resolve();
    }
    setState({ status: "saving", dirty: items.length });

    inFlight = (async () => {
      let retryIn: number | null = null;
      let startIsolating = false;
      try {
        for (const part of chunk(items, forKeepalive ? KEEPALIVE_MAX_BYTES : REQUEST_MAX_BYTES)) {
          const batch: SaveBatch = {
            upserts: part.flatMap((c) => (c.kind === "upsert" ? [c.input] : [])),
            deletes: part.flatMap((c) => (c.kind === "delete" ? [c.id] : [])),
            base: Object.fromEntries(part.map((c) => [c.id, serverVersion.get(c.id) ?? 0])),
          };
          let result: SaveResult;
          opts.onSaveStart?.();
          try {
            // keepalive lets the request outlive a closing tab; browsers cap it at 64KB
            result = await opts.save(batch, { keepalive: bytesOf(batch) < KEEPALIVE_MAX_BYTES });
          } catch (err) {
            opts.onSaveFailed?.();
            const rejected = err instanceof ApiError && (err.status === 400 || err.status === 413);
            const only = part.length === 1 ? part[0]! : null;
            if (rejected && only?.kind === "upsert") {
              const why = err.code === "quota_exceeded" ? t("save.trialFull") : t("save.saveRejected");
              refused.set(only.id, { version: only.version, message: rejectedMessage(only.el, why) });
              continue;
            }
            if (rejected) {
              startIsolating = true;
              break;
            }
            throw err;
          }
          const lost = new Set(result.conflicts.map((c) => c.id));
          for (const c of part) {
            if (lost.has(c.id)) { conflicted.add(c.id); continue; }
            const v = result.versions[c.id];
            if (v !== undefined) serverVersion.set(c.id, v);
            if (c.kind === "upsert") { saved.set(c.id, c.version); refused.delete(c.id); }
            else saved.delete(c.id);
          }
          if (lost.size > 0) opts.onConflict?.([...lost]);
          opts.onSaved?.(result);
        }
        failures = 0;
        if (startIsolating) {
          isolating = true;
          retryIn = 0;
        } else {
          isolating = false;
          setState(savedState());
        }
      } catch (err) {
        const dirty = dirtyCount();
        if (err instanceof ApiError && err.status === 401) {
          setState({ status: "blocked", dirty, message: t("save.loginExpired") });
        } else if (err instanceof ApiError && err.status === 404) {
          setState({ status: "blocked", dirty, message: t("save.boardDeleted"), gone: true });
        } else if (err instanceof ApiError && err.code === "element_in_other_space") {
          const id = String((err.body as { id?: string })?.id);
          const el = latest.find((e) => a.id(e) === id);
          if (el) refused.set(id, { version: a.version(el), message: rejectedMessage(el, t("save.cannotSave")) });
          retryIn = 0;
        } else {
          failures++;
          retryIn = backoffMs(failures);
          setState({ status: "error", dirty, message: err instanceof Error ? err.message : String(err), retryInMs: retryIn });
        }
      } finally {
        inFlight = null;
      }
      if (retryIn !== null) schedule(retryIn);
      // edits made while the request was in flight go out right away
      else if (!isBlocked() && dirtyCount() > 0) schedule(0);
    })();
    return inFlight;
  }

  return {
    observe(elements) {
      latest = elements;
      if (disposed) return;
      const dirty = dirtyCount();
      if (dirty === 0) return;
      if (current.status === "blocked") { setState({ ...current, dirty }); return; }
      if (current.status === "error") setState({ ...current, dirty });
      else if (!inFlight) setState({ status: "pending", dirty });
      schedule(debounceMs);
    },

    async flushNow({ keepalive = false } = {}) {
      if (timer !== null) { opts.clearTimer(timer); timer = null; }
      if (inFlight) await inFlight;
      if (timer !== null) { opts.clearTimer(timer); timer = null; }
      await attempt(keepalive);
      // a rejected batch switches to one-by-one; finish that pass now too
      if (timer !== null && isolating) { opts.clearTimer(timer); timer = null; await attempt(keepalive); }
    },

    adopt(elements) {
      for (const { el, serverVersion: v } of elements) {
        const id = a.id(el);
        // never back to an older version than this tab has seen
        if ((serverVersion.get(id) ?? -1) > v) continue;
        // one the server deleted itself (a highlight deleted with its cards) is not there to delete again
        if (a.deleted(el)) saved.delete(id);
        else saved.set(id, a.version(el));
        serverVersion.set(id, v);
        refused.delete(id);
        // this tab now has the server's copy: nothing of it is held back any more
        conflicted.delete(id);
      }
    },

    isUnsaved(id) {
      if (conflicted.has(id) || refused.has(id)) return true;
      const el = latest.find((e) => a.id(e) === id);
      if (!el) return false;
      // a delete not sent yet (saved: the server has it there)
      return a.deleted(el) ? saved.has(id) : saved.get(id) !== a.version(el);
    },

    isStuck: (id) => conflicted.has(id) || refused.has(id),

    knownVersion: (id) => serverVersion.get(id),

    hasUnsaved: () => inFlight !== null || dirtyCount() > 0,
    lostChanges: () => conflicted.size,
    state: () => current,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose() {
      disposed = true;
      if (timer !== null) opts.clearTimer(timer);
      listeners.clear();
    },
  };
}
