/**
 * The visitor's database: in memory (SQLite WASM), saved whole to the browser's storage after every write, and the
 * answer given only once it is saved (a Service Worker may be stopped at any moment: Task 0 lost 5 writes in 5 when it
 * answered first). docs/superpowers/specs/2026-11-19-trial-design.md, 第 2 節.
 *
 * - A request is handled one at a time, so what a request changed is what it changed (sqlite3_total_changes).
 * - A read that wrote by the way (the inbox expiring old items) is answered at once; its save goes on behind (waitUntil).
 * - A write that could not be saved, or would take the database past its limit, is dropped: the database is read again
 *   from what was saved, so nothing shows that is not kept.
 * - Saves carry a generation: another worker's save in between is never written over; this one reads that instead.
 * - A database it cannot bring up to date (a migration fails, a newer trial's, not a database) is kept as it was
 *   (and the one before it); everything but 清空重來 answers trial_data_old. The trial's data can be thrown away.
 *   Storage that fails for a moment is not that: the request answers trial_unavailable and the next one tries again.
 * - A full database still opens everything, and takes what needs no more room (edits, deletes); deletes keep their
 *   rows (they can be undone), so room comes back only with 清空重來.
 */
import type { Hono } from "hono";
import { MIGRATIONS, migrate } from "../../server/src/db/schema";
import type { AppEnv } from "../../server/src/http/app";
import { createTrialApp, dropStrayFiles } from "./app";
import type { TrialFiles } from "./trial-files";
import type { ImageMaker } from "./images";
import type { Sqlite, TrialDatabase } from "./sqlite";

/** how big the visitor's database may get: a save is the whole of it, so it is kept small enough to be quick */
export const TRIAL_LIMIT_BYTES = 16 * 1024 * 1024;

export interface Saved {
  bytes: Uint8Array;
  /** counts the saves; a save based on another generation is refused */
  generation: number;
}

/** another worker saved since this one read: its save is refused, so neither writes over the other */
export class StaleGeneration extends Error {
  constructor() {
    super("the trial's database was saved by another worker");
    this.name = "StaleGeneration";
  }
}

/** where the database is kept: IndexedDB in the browser (idb-store.ts) */
export interface TrialStore {
  load(): Promise<Saved | undefined>;
  /** saves `bytes` over generation `generation` and gives the new generation; StaleGeneration when it is not the kept one */
  save(bytes: Uint8Array, generation: number): Promise<number>;
  /** keeps a copy of what is saved now, before it is brought up to date */
  keepPrevious(): Promise<void>;
  /**
   * 清空重來: leaves an empty database (no bytes) at the next generation and gives it; the generation never goes back,
   * so a worker that read before cannot save over what follows
   */
  clear(): Promise<number>;
}

export interface TrialDbOptions {
  sqlite: Sqlite;
  store: TrialStore;
  limitBytes?: number;
  /** fills a new database (the template), through the app */
  fresh?: (app: Hono<AppEnv>) => Promise<void>;
  now?: () => number;
  /** the pictures, kept apart from the database (2026-12-19) */
  files?: TrialFiles;
  images?: ImageMaker;
  filesLimitBytes?: number;
}

export interface RequestInfo {
  /** the request's mode as the browser gave it (a Request made elsewhere cannot carry "navigate") */
  mode?: string;
  /** keeps the worker alive for what goes on after the answer */
  waitUntil?: (work: Promise<unknown>) => void;
}

type State =
  | { kind: "ready"; db: TrialDatabase; app: Hono<AppEnv>; generation: number }
  | { kind: "old"; generation: number };

const READS = new Set(["GET", "HEAD"]);
const answer = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-content-type-options": "nosniff" } });

function schemaVersion(db: TrialDatabase): number {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get()) return 0;
  return Number(db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").pluck().get() ?? 0);
}

export function createTrialDb(options: TrialDbOptions) {
  const { sqlite, store } = options;
  const limitBytes = options.limitBytes ?? TRIAL_LIMIT_BYTES;
  const appOf = (db: TrialDatabase) => createTrialApp(db, {
    ...(options.now ? { now: options.now } : {}),
    ...(options.files ? { files: options.files } : {}),
    ...(options.images ? { images: options.images } : {}),
    ...(options.filesLimitBytes ? { filesLimitBytes: options.filesLimitBytes } : {}),
  });
  /** the files a database does not know of are let go: before one just opened answers, and once a delete is saved */
  const tidy = async (db: TrialDatabase) => { if (options.files) await dropStrayFiles(db, options.files); };
  const tidyLater = () => inTurn(async () => {
    const now = await state;
    if (now?.kind === "ready") await tidy(now.db);
  }).catch((err) => console.warn(`the trial could not let go of its files: ${(err as Error).message}`));

  let state: Promise<State> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let saving: Promise<unknown> = Promise.resolve();

  /** runs `work` in turn with the requests */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = queue.then(work);
    queue = turn.catch(() => {});
    return turn;
  }

  /** saves, after every save asked for before it; each takes the generation the one before it left */
  function save(ready: Extract<State, { kind: "ready" }>, bytes: Uint8Array): Promise<void> {
    const done = saving.then(async () => { ready.generation = await store.save(bytes, ready.generation); });
    saving = done.catch(() => {});
    return done;
  }

  async function startFresh(generation: number): Promise<State> {
    const db = sqlite.open();
    migrate(db as never);
    await tidy(db);
    const ready: State = { kind: "ready", db, app: appOf(db), generation };
    if (options.fresh) {
      await options.fresh(ready.app);
      try {
        await save(ready, db.export());
      } catch (err) {
        db.close();
        // another worker made it first: theirs is the one
        if (err instanceof StaleGeneration) return open();
        throw err;
      }
    }
    return ready;
  }

  async function open(): Promise<State> {
    const saved = await store.load();
    if (!saved || saved.bytes.byteLength === 0) return startFresh(saved?.generation ?? 0);
    let db: TrialDatabase | undefined;
    let version: number;
    try {
      db = sqlite.open(saved.bytes);
      version = schemaVersion(db);
      if (version > MIGRATIONS.length) throw new Error(`saved by a newer trial (schema ${version})`);
    } catch (err) {
      db?.close();
      return old(saved, err);
    }
    // storage failing here is not old data: it goes up, and the next request tries again
    if (version < MIGRATIONS.length) await store.keepPrevious();
    try {
      migrate(db as never);
    } catch (err) {
      db.close();
      return old(saved, err);
    }
    await tidy(db);
    const ready: State = { kind: "ready", db, app: appOf(db), generation: saved.generation };
    if (version < MIGRATIONS.length) {
      try {
        await save(ready, db.export());
      } catch (err) {
        db.close();
        if (err instanceof StaleGeneration) return open();
        throw err;
      }
    }
    return ready;
  }

  function old(saved: Saved, err: unknown): State {
    console.warn(`the trial's saved database cannot be used: ${(err as Error).message}`);
    return { kind: "old", generation: saved.generation };
  }

  /** forgets what is in memory; the next request reads what is saved, after the saves already asked for */
  async function forget() {
    const before = state;
    state = undefined;
    const was = await before?.catch(() => undefined);
    await saving;
    if (was?.kind === "ready") was.db.close();
  }

  async function reset(): Promise<Response> {
    await forget();
    try {
      const generation = await store.clear();
      state = startFresh(generation);
      await state;
    } catch (err) {
      state = undefined;
      console.warn(`the trial could not start over: ${(err as Error).message}`);
      return answer({ error: "trial_save_failed" }, 503);
    }
    return new Response(null, { status: 204, headers: { "x-content-type-options": "nosniff" } });
  }

  async function run(request: Request, info: RequestInfo): Promise<Response> {
    const read = READS.has(request.method);
    // a page elsewhere can navigate here with a form (and no fetch can): never a write of the visitor's
    if (info.mode === "navigate" && !read) return answer({ error: "bad_origin" }, 403);
    const url = new URL(request.url);
    if (url.pathname === "/api/trial/reset") {
      if (request.method !== "POST") return answer({ error: "not_found" }, 404);
      const origin = request.headers.get("origin");
      if (origin !== null && origin !== url.origin) return answer({ error: "bad_origin" }, 403);
      return reset();
    }

    let current: State;
    try {
      current = await (state ??= open());
    } catch (err) {
      state = undefined;
      console.warn(`the trial's database could not be opened: ${(err as Error).message}`);
      return answer({ error: "trial_unavailable" }, 503);
    }
    if (current.kind === "old") {
      if (url.pathname === "/api/auth/me") return answer({ owner: true, admin: false, trial: true, dataOld: true }, 200);
      return answer({ error: "trial_data_old" }, 503);
    }
    const { db, app } = current;
    const changesBefore = db.totalChanges();
    const bytesBefore = db.usedBytes();
    const res = await app.fetch(request);
    if (db.totalChanges() === changesBefore) return res;
    const bytes = db.usedBytes();
    const midTransaction = db.inTransaction;
    // a delete is always kept, though it can take a little room (the trash keeps what it deleted): it is how a full
    // trial makes room again, with 清空垃圾桶 (2026-12-19)
    const deleting = request.method === "DELETE";
    if (midTransaction || (!deleting && bytes > limitBytes && bytes > bytesBefore)) {
      // past the limit (or, never expected, mid-transaction): what this request wrote is not kept
      await forget();
      if (read) return res;
      return midTransaction ? answer({ error: "internal" }, 500) : answer({ error: "quota_exceeded" }, 413);
    }
    const saved = save(current, db.export());
    if (read) {
      // the inbox expiring old items and the like: kept with the next save should this one not make it
      const behind = saved.then(tidyLater, (err) => {
        console.warn(`the trial could not save: ${(err as Error).message}`);
        // another worker saved: what is in memory is not what is kept, so read that again
        if (err instanceof StaleGeneration) void inTurn(forget);
      });
      info.waitUntil?.(behind);
      return res;
    }
    try {
      await saved;
      if (deleting) await tidy(db).catch((err) => console.warn(`the trial could not let go of its files: ${(err as Error).message}`));
      return res;
    } catch (err) {
      console.warn(`the trial could not save: ${(err as Error).message}`);
      await forget();
      return answer({ error: "trial_save_failed" }, 503);
    }
  }

  return {
    handle(request: Request, info: RequestInfo = {}): Promise<Response> {
      return inTurn(() => run(request, info));
    },
  };
}
