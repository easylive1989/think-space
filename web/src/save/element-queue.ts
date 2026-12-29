import type { ElementInput, ElementRecord, SaveBatch, SaveResult } from "@think/shared";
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
  /** the session expired (asked again now and then: the owner may have logged in again), or the space was deleted (`gone`) */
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
  /**
   * all the board's elements as the server has them now: one that is what this tab sent in a save whose answer never came is this
   * tab's own, saved, and later edits are based on it
   */
  recognise(server: readonly StoredElement[]): void;
  /** the server has this element, as far as this tab knows */
  holds(id: string): boolean;
  /** a save's answer never came, and whether the server wrote it is not known yet */
  awaitsAnswer(): boolean;
  /** this element has changes here the server does not have yet, or that it refused */
  isUnsaved(id: string): boolean;
  /** changes here the server refused, or kept out as a conflict: waiting for the server will not save them */
  isStuck(id: string): boolean;
  /** the server's version this tab's copy of the element is based on */
  knownVersion(id: string): number | undefined;
  hasUnsaved(): boolean;
  /** elements whose changes here were not saved because they were changed elsewhere; reloading discards them */
  lostChanges(): number;
  /** elements whose changes here the server refused (too large, the trial's space full); reloading discards them */
  refusedChanges(): number;
  state(): SaveQueueState;
  subscribe(fn: (s: SaveQueueState) => void): () => void;
  dispose(): void;
}

/** an element as the server has it */
export type StoredElement = Pick<ElementRecord, "id" | "kind" | "text" | "data" | "version">;

/** ms between tries while the session has expired */
const LOGIN_RETRY_MS = 15_000;
/** how many unanswered saves of an element are remembered */
const MAX_UNANSWERED = 50;
/** what an element holds, the same whatever order its fields come in */
const contentOf = (e: Pick<StoredElement, "kind" | "text" | "data">) =>
  JSON.stringify([e.kind, e.text, e.data], (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v);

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
  /** these elements as the server has them now: asked when a save is refused after one whose answer never came */
  readBack?: (ids: string[]) => Promise<readonly StoredElement[]>;
  /** a save whose answer never came turns out to have been written: it moved the board's revision on by one */
  onRecognised?: () => void;
  save: (batch: SaveBatch, opts: { keepalive: boolean }) => Promise<SaveResult>;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  debounceMs?: number;
  /** changes that keep coming are sent this long after the first at the latest */
  maxWaitMs?: number;
  maxBatch?: number;
}

export function createElementQueue<T>(opts: QueueOptions<T>): ElementQueue<T> {
  const a = opts.adapter;
  const rejectedMessage = (el: T, why: string) => t("save.rejected", { name: a.name(el) ?? t("save.oneElement"), why });
  const debounceMs = opts.debounceMs ?? 800;
  const maxWaitMs = opts.maxWaitMs ?? 5000;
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
  /** id -> what was sent of it in saves whose answer never came: the server may have written any of them */
  const unanswered = new Map<string, { version: number; content: string | null }[]>();
  let latest: readonly T[] = opts.initial;
  let timer: unknown = null;
  /** when the changes now waiting for the timer began to wait */
  let waitingSince: number | null = null;
  /** a save of this tab's was known again since it was last asked: what changed after it can go out at once */
  let recognisedInPass = false;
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
  const isGone = () => current.status === "blocked" && !!current.gone;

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

  /** the server has it, or may (it was sent, and the answer never came): deleting it here deletes it there */
  const mayBeThere = (id: string) => saved.has(id) || unanswered.has(id);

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
        if (mayBeThere(id)) items.push({ kind: "delete", id, bytes: id.length + 3 + baseBytes(id) });
      } else if (saved.get(id) !== version) {
        const input = a.toInput(el);
        items.push({ kind: "upsert", id, version, input, bytes: bytesOf(input) + baseBytes(id), el });
      }
    }
    return items;
  }
  /** how many changes() would give, without making them: asked on every frame of a pan */
  function dirtyCount(): number {
    let n = 0;
    for (const el of latest) {
      const id = a.id(el);
      if (conflicted.has(id)) continue;
      const version = a.version(el);
      if (a.deleted(el) ? !mayBeThere(id) : saved.get(id) === version) continue;
      if (refused.get(id)?.version === version || (!a.deleted(el) && !a.ready(el))) continue;
      n++;
    }
    return n;
  }

  /** a save went out and its answer never came: what it held is kept, to be known again */
  function noteUnanswered(part: Item<T>[]) {
    for (const c of part) {
      const sent = unanswered.get(c.id) ?? [];
      const one = c.kind === "upsert" ? { version: c.version, content: contentOf(c.input) } : { version: -1, content: null };
      if (sent.at(-1)?.version !== one.version) sent.push(one);
      unanswered.set(c.id, sent.slice(-MAX_UNANSWERED));
    }
  }

  /** `whole`: these are all the board's elements, so one this tab deleted that is not among them was deleted by it */
  function recognise(server: readonly StoredElement[], whole = false) {
    let settled = 0;
    for (const s of server) {
      const mine = unanswered.get(s.id);
      if (!mine || (serverVersion.get(s.id) ?? 0) >= s.version) continue;
      const content = contentOf(s);
      const sent = mine.findLast((m) => m.content === content);
      if (!sent) continue;
      unanswered.delete(s.id);
      serverVersion.set(s.id, s.version);
      saved.set(s.id, sent.version);
      conflicted.delete(s.id);
      settled++;
    }
    if (whole) {
      const there = new Set(server.map((s) => s.id));
      for (const [id, sent] of unanswered) {
        if (there.has(id) || !saved.has(id) || !sent.some((m) => m.content === null)) continue;
        settleDeleted(id, (serverVersion.get(id) ?? 0) + 1);
        settled++;
      }
    }
    if (settled) recognisedInPass = true;
    return settled > 0;
  }

  /** this tab's delete was written: the element is not on the server (one put back here since is a new one there) */
  function settleDeleted(id: string, version: number) {
    unanswered.delete(id);
    conflicted.delete(id);
    serverVersion.set(id, version);
    saved.delete(id);
  }

  /** which of these conflicts are with this tab's own save whose answer never came; those are settled */
  async function withoutOwn(conflicts: SaveResult["conflicts"]): Promise<SaveResult["conflicts"]> {
    const doubtful = conflicts.filter((c) => unanswered.has(c.id));
    if (!doubtful.length) return conflicts;
    let own = false;
    for (const c of doubtful) {
      if (!c.deleted || !unanswered.get(c.id)!.some((m) => m.content === null)) continue;
      settleDeleted(c.id, c.version);
      own = recognisedInPass = true;
    }
    const there = doubtful.filter((c) => !c.deleted).map((c) => c.id);
    if (there.length && opts.readBack && recognise(await opts.readBack(there))) own = true;
    // one save held them all: the board's revision moved on by one
    if (own) opts.onRecognised?.();
    return conflicts.filter((c) => !doubtful.includes(c) || unanswered.has(c.id));
  }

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

  /** the server took this change */
  function landed(c: Item<T>, result: SaveResult) {
    const v = result.versions[c.id];
    if (v !== undefined) serverVersion.set(c.id, v);
    if (c.kind === "upsert") { saved.set(c.id, c.version); refused.delete(c.id); }
    else saved.delete(c.id);
    unanswered.delete(c.id);
  }

  function schedule(ms: number) {
    if (disposed) return;
    if (timer !== null) opts.clearTimer(timer);
    timer = opts.setTimer(() => { timer = null; waitingSince = null; void attempt(false); }, ms);
  }

  function attempt(forKeepalive: boolean): Promise<void> {
    if (inFlight) return inFlight;
    if (isGone()) return Promise.resolve();
    const items = changes();
    if (items.length === 0) {
      if (current.status !== "saved") setState(savedState());
      return Promise.resolve();
    }
    // while the session is expired the light keeps saying so
    if (!isBlocked()) setState({ status: "saving", dirty: items.length });

    inFlight = (async () => {
      let retryIn: number | null = null;
      let startIsolating = false;
      /** said once this attempt is over: who hears "saved" finds nothing on its way */
      let next: SaveQueueState | null = null;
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
              unanswered.delete(only.id);
              continue;
            }
            if (rejected) {
              startIsolating = true;
              break;
            }
            // no answer, or one from something in between (a proxy): the server may have written it all the same
            if (!(err instanceof ApiError) || err.status === 0 || err.status >= 500) noteUnanswered(part);
            throw err;
          }
          const refusedHere = new Set(result.conflicts.map((c) => c.id));
          let real: SaveResult["conflicts"];
          try {
            real = await withoutOwn(result.conflicts);
          } catch (err) {
            // whose they are is not known yet: the rest of the batch counts, these are tried again
            opts.onSaveFailed?.();
            for (const c of part) if (!refusedHere.has(c.id)) landed(c, result);
            throw err;
          }
          const lost = new Set(real.map((c) => c.id));
          for (const c of part) {
            if (lost.has(c.id)) { conflicted.add(c.id); unanswered.delete(c.id); continue; }
            if (!refusedHere.has(c.id)) landed(c, result);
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
          next = savedState();
        }
      } catch (err) {
        const dirty = dirtyCount();
        if (err instanceof ApiError && err.status === 401) {
          next = { status: "blocked", dirty, message: t("save.loginExpired") };
          retryIn = LOGIN_RETRY_MS;
        } else if (err instanceof ApiError && err.status === 404) {
          next = { status: "blocked", dirty, message: t("save.boardDeleted"), gone: true };
        } else if (err instanceof ApiError && err.code === "element_in_other_space") {
          const id = String((err.body as { id?: string })?.id);
          const el = latest.find((e) => a.id(e) === id);
          if (el) refused.set(id, { version: a.version(el), message: rejectedMessage(el, t("save.cannotSave")) });
          retryIn = 0;
        } else {
          failures++;
          retryIn = backoffMs(failures);
          next = { status: "error", dirty, message: err instanceof Error ? err.message : String(err), retryInMs: retryIn };
        }
      } finally {
        inFlight = null;
      }
      if (next) setState(next);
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
      waitingSince ??= opts.now();
      schedule(Math.max(0, Math.min(debounceMs, waitingSince + maxWaitMs - opts.now())));
    },

    async flushNow({ keepalive = false } = {}) {
      if (timer !== null) { opts.clearTimer(timer); timer = null; }
      if (inFlight) await inFlight;
      if (timer !== null) { opts.clearTimer(timer); timer = null; }
      recognisedInPass = false;
      await attempt(keepalive);
      // a rejected batch switches to one-by-one; finish that pass now too
      // (as does one that found this tab's own save, whose answer was lost: what was typed after it goes now)
      for (let i = 0; i < 3 && timer !== null && (isolating || recognisedInPass); i++) {
        recognisedInPass = false;
        opts.clearTimer(timer);
        timer = null;
        await attempt(keepalive);
      }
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
        unanswered.delete(id);
        // this tab now has the server's copy: nothing of it is held back any more
        conflicted.delete(id);
      }
    },

    recognise(server) { recognise(server, true); },
    holds: (id) => saved.has(id),
    awaitsAnswer: () => unanswered.size > 0,

    isUnsaved(id) {
      if (conflicted.has(id) || refused.has(id)) return true;
      const el = latest.find((e) => a.id(e) === id);
      if (!el) return false;
      // a delete not sent yet (saved: the server has it there)
      return a.deleted(el) ? mayBeThere(id) : saved.get(id) !== a.version(el);
    },

    isStuck: (id) => conflicted.has(id) || refused.has(id),

    knownVersion: (id) => serverVersion.get(id),

    hasUnsaved: () => inFlight !== null || dirtyCount() > 0,
    lostChanges: () => conflicted.size,
    refusedChanges() {
      if (refused.size === 0) return 0;
      return latest.filter((el) => refused.get(a.id(el))?.version === a.version(el) && !a.deleted(el)).length;
    },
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
